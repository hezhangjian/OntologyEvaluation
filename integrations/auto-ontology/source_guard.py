"""Verify the unchanged upstream files executed by the component bridge."""
from __future__ import annotations
from contextlib import contextmanager
import hashlib
import importlib.abc
import importlib.util
import os
from pathlib import Path
import sys

UPSTREAM_COMMIT = "db106c3b76111bf8f588a67f0611fb942bdcabdd"
FRAMEWORK_VERSION = "1.3.0"
ENTRYPOINT = "auto_ontology.semantic.term_extractor.extract_term"
SCOPE = "single_table_terms"
SOURCE_FILES = ('auto_ontology/__init__.py', 'auto_ontology/catalog/__init__.py', 'auto_ontology/catalog/constants.py', 'auto_ontology/dal/__init__.py', 'auto_ontology/dal/datasources.py', 'auto_ontology/dal/schema.py', 'auto_ontology/dal/session.py', 'auto_ontology/dal/sql_fragments.py', 'auto_ontology/dal/tags.py', 'auto_ontology/dal/users.py', 'auto_ontology/infra/__init__.py', 'auto_ontology/infra/postgres.py', 'auto_ontology/semantic/__init__.py', 'auto_ontology/semantic/constants.py', 'auto_ontology/semantic/date_format.py', 'auto_ontology/semantic/deterministic.py', 'auto_ontology/semantic/domain.py', 'auto_ontology/semantic/models.py', 'auto_ontology/semantic/term_extractor.py', 'auto_ontology/utils/__init__.py', 'auto_ontology/utils/catalog_reembed.py', 'auto_ontology/utils/column_types.py', 'auto_ontology/utils/embedding.py', 'auto_ontology/utils/embedding_rows.py', 'auto_ontology/utils/llm_invoke.py', 'auto_ontology/utils/model_config.py', 'auto_ontology/utils/retriever.py', 'auto_ontology/utils/sample_values.py', 'auto_ontology/vdb/__init__.py', 'auto_ontology/vdb/postgres.py', 'auto_ontology/vdb/records.py', 'pyproject.toml')
SOURCE_DIGEST = "ced245feb1f59a5ccae9bfb881bdf4b20e7c25a5b88730e810780f646e80660f"


def _read_verified_source(source: str | None = None) -> tuple[Path, dict[str, bytes]]:
    configured = source if source is not None else os.environ.get("AUTO_ONTOLOGY_SOURCE", "")
    if not configured:
        raise ValueError("Set AUTO_ONTOLOGY_SOURCE to the reviewed upstream source checkout.")
    root = Path(configured).resolve()
    digest = hashlib.sha256()
    contents: dict[str, bytes] = {}
    try:
        for name in SOURCE_FILES:
            contents[name] = (root / name).read_bytes()
            digest.update(name.encode() + b"\0" + contents[name] + b"\0")
    except OSError:
        raise ValueError("The reviewed upstream component source is incomplete.") from None
    if digest.hexdigest() != SOURCE_DIGEST:
        raise ValueError("Upstream source differs from the reviewed commit; refusing generation.")
    return root, contents


def verify_source(source: str | None = None) -> Path:
    return _read_verified_source(source)[0]


class _ReviewedLoader(importlib.abc.Loader):
    """Execute the exact verified bytes without consulting bytecode caches."""

    def __init__(self, filename: Path, content: bytes):
        self.filename, self.content = filename, content

    def create_module(self, spec):
        return None

    def exec_module(self, module):
        code = compile(self.content, str(self.filename), "exec", dont_inherit=True)
        exec(code, module.__dict__)


class _ReviewedFinder(importlib.abc.MetaPathFinder):
    def __init__(self, root: Path, contents: dict[str, bytes]):
        self.entries = {}
        for relative, content in contents.items():
            if not relative.endswith(".py"):
                continue
            package = relative.endswith("/__init__.py")
            name = relative[:-12] if package else relative[:-3]
            self.entries[name.replace("/", ".")] = (root / relative, content, package)

    def find_spec(self, fullname, path=None, target=None):
        if fullname != "auto_ontology" and not fullname.startswith("auto_ontology."):
            return None
        if fullname not in self.entries:
            raise ImportError("The component requested an unreviewed upstream module.")
        filename, content, package = self.entries[fullname]
        return importlib.util.spec_from_file_location(
            fullname, filename, loader=_ReviewedLoader(filename, content),
            submodule_search_locations=[str(filename.parent)] if package else None,
        )

    def validate_loaded(self):
        for name, module in tuple(sys.modules.items()):
            if name != "auto_ontology" and not name.startswith("auto_ontology."):
                continue
            if name not in self.entries or module is None:
                raise ImportError("An unreviewed upstream module is already loaded.")
            filename, _, package = self.entries[name]
            actual = getattr(module, "__file__", None)
            origin = getattr(getattr(module, "__spec__", None), "origin", None)
            if not actual or not origin or Path(actual).resolve() != filename.resolve() or Path(origin).resolve() != filename.resolve():
                raise ImportError("An upstream module was loaded outside the reviewed source files.")
            if package and list(getattr(module, "__path__", [])) != [str(filename.parent)]:
                raise ImportError("An upstream package has an unreviewed search path.")


@contextmanager
def reviewed_imports(source: str | Path):
    """Keep upstream imports inside the verified manifest, without sys.path changes."""
    root, contents = _read_verified_source(str(source))
    finder = _ReviewedFinder(root, contents)
    finder.validate_loaded()
    sys.meta_path.insert(0, finder)
    try:
        yield finder
        finder.validate_loaded()
    finally:
        sys.meta_path.remove(finder)
