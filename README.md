# OntologyEvaluation

<img src="portal/public/ontology-evaluation-icon.svg" alt="OntologyEvaluation" width="96" />

**OntologyEvaluation is an external evaluation tool for ontology platforms.**

**OntologyEvaluation is an external evaluation tool for ontology platforms. It uses explicit business scenarios, evaluation criteria, and verifiable evidence to assess platforms and their versions, supporting platform selection and continuous improvement.**

The product supports multiple evaluation capabilities. **Modeling evaluation is the current development focus**, alongside existing capabilities such as answer evaluation. Modeling evaluation is one module within the broader platform evaluation tool.

We want users to answer three questions:

1. How does a particular platform capability perform under a defined business scenario and set of criteria?
2. How does it differ from other platforms or versions, and what evidence supports that comparison?
3. After a platform update, which problems have improved, which remain, and what needs further verification?

This README guides product design, interface design, and development. It distinguishes product goals, current capabilities, and proposed improvements. For usage, integration, and deployment instructions, see the [Usage and Development Guide](docs/usage.md).

## Why this product exists

Ontology platforms differ in their inputs, processing workflows, output formats, and capabilities. Platform selection and development require evaluating these capabilities against concrete business tasks, establishing common conditions, and preserving actual outputs and the basis for each judgment.

When source materials, generated results, review comments, and versions are stored separately, teams struggle to identify which inputs and criteria support a conclusion. They may not even be able to establish whether two evaluations examined the same thing.

OntologyEvaluation organizes evaluation outside the platforms under test, keeping objectives, inputs, platform versions, execution results, checks, and human judgments together. Its lasting value is turning business requirements into reusable evaluation scenarios, providing concrete evidence for selection, iteration, and issue tracking.

## What “external” means

| Participant | Responsibility |
| --- | --- |
| Users and domain experts | Supply scenarios and materials, define evaluation requirements, and contribute judgments that require domain knowledge. |
| Platform under test | Perform the task being evaluated and return ontologies, answers, or other artifacts. This may be an in-house or third-party platform. |
| OntologyEvaluation | Independently organize inputs and criteria, invoke platforms through connectors or accept imported results, run checks, compare versions, and preserve evidence and reports. |

The evaluation tool and the platform under test have separate responsibilities. The platform generates modeling results; invoking generation from this tool is one way to obtain artifacts for evaluation. For platforms without an API, users can import existing results and explicitly record their provenance and any conditions that cannot be verified.

Platform-reported metrics, execution success, evaluation checks, and human conclusions must be recorded and interpreted separately. External deployment alone does not establish objectivity: conclusions still depend on the quality of the scenarios, criteria, and evidence.

## Product capabilities

| Layer | Current scope | Purpose |
| --- | --- | --- |
| Evaluation capability | **Modeling evaluation: current focus** | Assess whether platform-generated ontologies and related artifacts meet specified business requirements, and compare platforms and versions. |
| Evaluation capability | **Answer evaluation: already available** | Assess platform answers to business questions, preserving both initial grades and human reviews. |
| Supporting capabilities | Platform connections and configuration, source materials and results, versions, execution history, and reports | Provide verifiable inputs, outputs, and history for different evaluations. |
| Extension direction | Additional evaluation capabilities driven by actual needs | Define each capability's subject, inputs, methods, conclusions, and limitations separately. |

This is a product-level division of responsibilities. Modules currently retain separate records and entry points, and their supporting capabilities are not yet fully unified. This table does not describe an already implemented unified evaluation engine.

Each evaluation should identify **the platform and version, the capability under test, the business scenario, the inputs and criteria, and the observed results**. A single platform can be evaluated; comparing multiple platforms is one supported use case.

## Users and decisions

| User | When they use the tool | What it should help them do |
| --- | --- | --- |
| Ontology platform developers | After adding capabilities, fixing issues, or updating models or prompts | Identify unmet requirements, verify improvements, and detect regressions. |
| Domain experts and modeling reviewers | When reviewing modeling results for a business scenario | Compare source materials with the model and explain acceptance, required improvements, or insufficient evidence. |
| Technical leads | When selecting a platform or deciding whether a version is ready for the next step | Compare alternatives, execution failures, and unresolved issues within an explicit evaluation scope. |

The current modeling evaluation work prioritizes ontology construction developers and the domain and modeling experts involved in acceptance reviews. Evaluation reports then help decision-makers choose whether to adopt a result or continue improving it.

## Current focus: modeling evaluation

Modeling evaluation asks: **Given these source materials and business requirements, does the platform's ontology construction output meet the requirements, and what needs improvement?**

Evaluation can start with existing artifacts or invoke a platform to generate them. The tool stores intermediate modeling artifacts to support investigation; parsing, extraction, and fusion inside the platform remain the platform's responsibility. A failed artifact check does not, by itself, identify which internal platform component caused the problem.

### A concrete example

The repository's X200 soldering anomaly example identifies the time allowed for solder paste to reach room temperature, ambient humidity, the reflow profile, and night-shift operations as factors requiring attention. It states that **the available evidence is insufficient to establish a single root cause**.

Suppose a candidate result instead asserts that “humidity is the sole root cause of this anomaly.” The reviewer needs to determine whether the result faithfully preserves the uncertainty in the source material.

A useful evaluation should help the team:

1. Define the acceptance requirement: distinguish factors under investigation from confirmed root causes, with supporting evidence.
2. Preserve the source and candidate result so the disputed content can be reviewed alongside its source location.
3. Check the agreed conditions and add human judgments about relationship meaning, uncertainty, and business validity.
4. Record required changes, such as removing an unsupported sole-cause assertion and adding candidate factors and their sources.
5. Submit the revised result, evaluate it against the same materials and criteria, and preserve the differences and reasons for each judgment.

The evaluation should explain which requirements are satisfied, what still needs revision, where evidence remains insufficient, and how to verify the next step. This supports a decision about whether to accept the result within the scope of this evaluation.

This is an illustrative scenario based on the repository's sample materials. The hypothetical defect and correction are not measured findings about an existing platform. Current automatic checks only evaluate configured text or field conditions; the semantic judgments above require human involvement.

### What modeling and answer evaluations establish

The subject of evaluation must be explicit to avoid combining different kinds of performance into one quality claim. The following table distinguishes layers of evidence; it does not imply that three separate evaluation modules already exist.

| Layer | Question being evaluated | X200 example |
| --- | --- | --- |
| Ontology model: concepts, relationships, and constraints | Does the model provide the structure required to represent the business domain, with appropriate definitions and constraints? | Can it distinguish candidate contributing factors from confirmed root causes, with clear meanings for both relationships? |
| Instances and facts: records of a particular event | Are the records faithful to their sources, without omissions, confusion, or unsupported assertions? | Has “humidity was elevated” been incorrectly recorded as “humidity was proven to be the sole root cause”? |
| Application outcomes: using results to perform business tasks | Do answers or query results meet the task requirements? | When asked whether a single root cause can be established, does the answer preserve the conclusion that evidence is insufficient? |

Answer evaluation provides one kind of evidence about application outcomes. Answers can currently be entered manually or imported from files. The system does not verify that an answer actually used the ontology under evaluation, nor does it automatically link answer tasks to modeling cases. Interpreting answers as evidence of modeling quality therefore requires the model and source evidence as well.

Each scenario should select the requirements it needs: business coverage, source support, appropriate concepts and relationships, correctly expressed constraints, and changes between versions. These are acceptance dimensions; which ones can be checked automatically depends on the available evaluators.

### The modeling evaluation journey

This is the intended product journey. Existing pages still need to be organized around it.

| User objective | User input or action | Expected feedback and next step |
| --- | --- | --- |
| State the decision to make | Provide a business question and evaluation scope. | A clear objective, with a path to add materials and acceptance requirements. |
| Establish the basis for judgment | Provide source materials, references, requirements, and checking methods. | Visibility into supported requirements and those needing expert judgment or more evidence. |
| Prepare results for evaluation | Import existing results or invoke a selected platform. | Explicit versions, provenance, and execution status; failures can be handled individually. |
| Understand the findings | Run checks, inspect evidence, and add human judgments. | Requirements that are satisfied, unmet, or not yet assessed, with traceable evidence. |
| Verify improvement | Revise results or add a version, then evaluate again. | Improvements and regressions when conditions are comparable; an explanation when conditions change. |
| Make and communicate a decision | Record acceptance, reasoning, and follow-up work. | A traceable report that preserves the materials and judgments used at the time. |

An evaluation does not require every modeling stage to be filled in first. It can begin with a candidate ontology; parsing, fusion, and other intermediate artifacts can be added when needed to explain a finding.

Reports should prioritize **objective and scope → human conclusion and reasoning → key issues and unresolved judgments → evidence and version changes → next actions**. Execution success, automatic check results, and human acceptance must remain distinct.

## Current capabilities and limitations

The following reflects the current `dev` implementation. This documentation update did not rerun live platforms or models.

| Capability | Current implementation | Limits of the conclusion |
| --- | --- | --- |
| Evaluation objectives and evidence | Stores business concerns, expected outcomes, original attachments, stage artifacts, and manually linked sources. | Source links and explanations require user input; automatic semantic tracing of individual claims is not available. |
| Rule checks | Text inclusion, text exclusion, JSON field-path existence, and items requiring human judgment. | Field existence does not establish value correctness. TTL is currently checked as text. Comprehensive semantic consistency and constraint reasoning are not implemented. |
| History and review | Saves source metadata, artifact and rule snapshots; appends human conclusions; exports Markdown reports. | Human judgments remain separate from automatic results and do not overwrite historical checks. |
| Platform and version comparison | Stores each variant's artifacts separately; supports checking stored results, invoking generation, and rerunning with fixed conditions. | Comparisons apply to the selected materials and rules, not to a platform's universal superiority. |
| Generation service integration | Invokes configured Semantica bridges or compatible HTTP services, and accepts manually imported results. | Graph-to-ontology and text-to-ontology are different tasks. PDF and Word files can be preserved as evidence but are not automatically parsed into generation inputs. |
| Answer evaluation | Accepts submitted or imported answers, applies initial text-matching grades, supports human review, and exports CSV. | Reference scores are not semantic accuracy measures and do not prove that the ontology was used. |
| Background evaluation | A separate worker executes modeling comparisons and enabled schedules. | Checking existing results and invoking fresh generation are different operations. Schedules are disabled by default. |

Comparisons should keep the task, materials, input mode, and checking criteria fixed while identifying the factors intentionally varied: the platform, version, model, or prompt may itself be the subject of comparison. Changes to materials or criteria must be explained rather than reported directly as improvement. An input fingerprint on a manually imported artifact records the conditions at registration; it does not prove that the external platform used those inputs. Rerunning with fixed conditions also does not guarantee identical generative model outputs.

Connectors currently support different capabilities: the local manual adapter supports answer evaluation, while the Semantica bridge and compatible HTTP services support modeling comparisons. Configuring a connection does not make every capability of that platform available for evaluation.

Modeling cases, platform comparisons, and answer evaluations currently have separate records and entry points; they do not form a unified end-to-end task. Automatically discovering previously unspecified missing concepts or relationship errors, repairing ontologies, and executing queries against an ontology to validate business questions are possible future capabilities.

## Interface design principles

These are design requirements, not claims about the existing interface. Global navigation should communicate that the platform evaluation tool contains different evaluation capabilities. Within modeling evaluation, work should follow that module's tasks. Names, descriptions, and landing pages must make the distinction between this tool and the ontology platform under test clear.

1. **Separate the product and module levels.** Product navigation provides access to modeling evaluation, answer evaluation, and platform management. Generation, import, and comparison are operations within modeling evaluation; no single operation defines the whole tool.
2. **Organize pages around the current decision.** Users should always know which capability of which platform and version they are evaluating, for which business question, and against which requirements.
3. **Prioritize progress and next actions on module landing pages.** New users should see a concrete example and a way to start. Existing evaluations should show recent findings, unresolved judgments, and a continuation action. Material counts are supporting information.
4. **Provide a clear primary action at each step.** Add missing materials, check available results, or inspect disputed evidence. First-time users should not need to understand adapters, workers, input fingerprints, or storage structures.
5. **Make the target of each operation explicit.** Before execution, show which result will be checked, whether the platform will be called again, and whether new materials will be used. Users should not have to distinguish internal sets of artifacts and execution records themselves.
6. **Explain findings before exposing detail.** Present the conclusion, key issues, and unresolved items first. Reveal source text, model excerpts, intermediate stages, rule expressions, connection settings, and complete history as needed.
7. **Keep automatic results and human judgments visible separately.** Missing rules, missing artifacts, execution failures, and pending human judgments must not appear as passes. Counts of passed checks must include their evaluation scope.
8. **Explain comparison conditions before showing differences.** Preserve failed alternatives and their causes. Explain when changes in materials or criteria prevent direct comparison, and let users continue addressing unfinished work.
9. **Introduce configuration when it is needed.** Platform connections support invoking capabilities or retrieving results; schedules support ongoing evaluation. Users importing existing artifacts should be able to record platform and version provenance without first configuring a callable service.

## Current phase: modeling evaluation priorities and acceptance

The next phase focuses on completing this modeling evaluation journey: a platform's output for a business scenario → checks and human judgment → evaluation after revision. The overall structure should retain space for multiple evaluation capabilities. New capabilities should use the core concepts of platforms, versions, scenarios, results, and evidence while defining their own assessment methods.

| Priority | Work to complete | Acceptance criteria |
| --- | --- | --- |
| Complete one useful evaluation | Connect the objective, version under evaluation, checking action, and findings. | Users can independently explain what they are checking, what the results mean, and what to do next. |
| Make improvement verifiable | Show specific check changes, evidence, and human reasoning before and after a revision. | Changes can be explained under comparable conditions; changed conditions do not produce false improvement claims. |
| Extend checking capabilities | Add semantic, constraint, or query evaluators for actual business defects. | Each evaluator explains its subject, method, evidence, and limitations, with explicit validation cases. |
| Expand ongoing evaluation | Add platform integrations and scheduled evaluation as needed. | Execution status, failure causes, historical conditions, and reports remain understandable and traceable. |

Every feature or interface change should identify the user and decision it supports, the current obstacle, and how the outcome will be verified.

Product acceptance should cover at least: importing an initial result, insufficient evidence for a check, correcting a failed check, comparing after conditions change, and revisiting history after saving a human judgment. Product usefulness should be assessed through users' ability to find issues and evidence, complete reviews, and explain their next steps. File, rule, and task counts indicate usage volume. These are proposed acceptance requirements; these user outcome measures have not yet been collected.

## Development and operation

Stack: TypeScript, React, React Router, Vite, HeroUI, Fastify, and SQLite. `portal/` provides the interface; `server/` provides the API, evaluation logic, and worker. Shared browser-safe types live in `server/src/shared/`.

Requires Node.js 22.22+ and pnpm 10.33.0. Run from the current worktree root:

```bash
pnpm install --frozen-lockfile
export ONTOLOGY_DATA_ROOT=/absolute/path/to/your/evaluation-data
pnpm dev
```

Open [http://localhost:15051](http://localhost:15051). Modeling comparisons and scheduled tasks require the worker. Set the same data root in another terminal and run `pnpm worker`, or start all services together with `pnpm dev:all`.

Common checks:

```bash
pnpm typecheck
pnpm lint
pnpm test:unit
pnpm build
```

- [Usage and Development Guide](docs/usage.md): current workflows, data storage, production startup, Docker, and isolated validation.
- [Semantica Integration Guide](integrations/semantica/README.md): input modes, protocol, model configuration, and integration validation.
- [Development Guidelines](AGENTS.md): iterate on `dev`, preserve existing data, use pnpm, and sign off commits using Conventional Commits messages.
