import { Link, useLocation } from "react-router";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import "./app-shell.css";

const PREFERENCE = "ontology-evaluation.sidebar.collapsed";
const PREFERENCE_EVENT = "ontology-evaluation:sidebar";
let fallbackPreference = false;
let storageUnavailable = false;
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener(PREFERENCE_EVENT, listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener(PREFERENCE_EVENT, listener);
  };
}
function readPreference() {
  if (storageUnavailable) return fallbackPreference;
  try { return window.localStorage.getItem(PREFERENCE) === "true"; }
  catch { storageUnavailable = true; return fallbackPreference; }
}
function rememberPreference(value: boolean) {
  fallbackPreference = value;
  try { window.localStorage.setItem(PREFERENCE, String(value)); } catch { storageUnavailable = true; }
  window.dispatchEvent(new Event(PREFERENCE_EVENT));
}

type IconName = "comparison" | "model" | "answers" | "settings" | "panel" | "menu" | "close";
function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    comparison: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9h18M9 4v16M15 4v16" /></>,
    model: <><rect x="8" y="2" width="8" height="6" rx="1.5" /><rect x="2" y="16" width="7" height="6" rx="1.5" /><rect x="15" y="16" width="7" height="6" rx="1.5" /><path d="M12 8v4M5.5 16v-4h13v4" /></>,
    answers: <><path d="M20 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" /><path d="M7 8h9M7 12h6" /></>,
    settings: <><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="3" fill="currentColor" stroke="none" /><circle cx="16" cy="17" r="3" fill="currentColor" stroke="none" /></>,
    panel: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18M15 9l-3 3 3 3" /></>,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
  };
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}

const NAV: Array<{href: string; label: string; icon: IconName; active: (path: string) => boolean}> = [
  {href: "/platform-comparison", label: "平台功能对比", icon: "comparison", active: path => path === "/" || path === "/platform-comparison"},
  {href: "/modeling", label: "建模评估", icon: "model", active: path => path === "/modeling" || path === "/cases" || path.startsWith("/cases/")},
  {href: "/tasks", label: "答题评估", icon: "answers", active: path => ["/tasks", "/eval-sets", "/results"].some(prefix => path === prefix || path.startsWith(prefix + "/"))},
  {href: "/platforms", label: "平台设置", icon: "settings", active: path => path === "/platforms" || path.startsWith("/platforms/")},
];

function Navigation({ pathname, collapsed, onNavigate }: { pathname: string; collapsed: boolean; onNavigate?: () => void }) {
  return <nav aria-label="功能导航" className="oe-navigation">
    <p className="oe-navigation-label" aria-hidden={collapsed}>评估工作台</p>
    {NAV.map(item => <Link key={item.href} to={item.href} onClick={onNavigate} aria-label={item.label}
      aria-current={item.active(pathname) ? "page" : undefined} data-tooltip={item.label}
      className={`oe-navigation-link ${item.active(pathname) ? "is-active" : ""} ${item.icon === "settings" ? "oe-settings-link" : ""}`}>
      <Icon name={item.icon} /><span className="oe-navigation-text">{item.label}</span>
    </Link>)}
  </nav>;
}

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const pathname = location.pathname.replace(/\/+$/, "") || "/";
  const collapsed = useSyncExternalStore(subscribe, readPreference, () => false);
  const mobileNavigation = useRef<HTMLDialogElement>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const section = NAV.find(item => item.active(pathname)) ?? NAV[0];
  const answerArea = section.icon === "answers";
  const comparisonArea = NAV[0].active(pathname);
  function closeMobile() { mobileNavigation.current?.close(); }
  return <div className={`oe-shell${collapsed ? " is-collapsed" : ""}${comparisonArea ? " oe-comparison-area" : ""}`}>
    <a className="oe-skip-link" href="#main-content">跳到主要内容</a>
    <aside className="oe-sidebar" aria-label="工作台侧边栏">
      <div className="oe-brand-row">
        <Link className="oe-brand" to="/" aria-label="OntologyEvaluation 平台功能对比"><span className="oe-brand-mark">O</span><span className="oe-brand-name">Ontology<span>Evaluation</span></span></Link>
        <button type="button" className="oe-icon-button oe-collapse" onClick={() => rememberPreference(!collapsed)} aria-label={collapsed ? "展开侧边栏" : "收起侧边栏"} aria-expanded={!collapsed}><Icon name="panel" /></button>
      </div>
      <Navigation pathname={pathname} collapsed={collapsed} />
      <p className="oe-sidebar-note">让每一次建模都有据可查</p>
    </aside>
    <div className="oe-content">
      <header className="oe-topbar">
        <div className="oe-location">
          <button type="button" className="oe-icon-button oe-mobile-menu" aria-label="打开功能导航" aria-haspopup="dialog" aria-expanded={mobileOpen} onClick={() => { mobileNavigation.current?.showModal(); setMobileOpen(true); }}><Icon name="menu" /></button>
          <span>{section.label}</span>
          {pathname.startsWith("/cases") && <><span aria-hidden="true" className="oe-location-divider">/</span><Link to="/cases">评估记录</Link></>}
        </div>
        {answerArea && <nav className="oe-answer-links" aria-label="答题评估步骤">
          {[{href:"/eval-sets",label:"准备问题"},{href:"/tasks",label:"录入答案"},{href:"/results",label:"查看结果"}].map(item => <Link key={item.href} to={item.href} aria-current={pathname === item.href ? "page" : undefined}>{item.label}</Link>)}
        </nav>}
      </header>
      <main id="main-content" className="oe-main" tabIndex={-1}>{children}</main>
    </div>
    <dialog ref={mobileNavigation} className="oe-mobile-dialog" aria-label="功能导航" onClose={() => setMobileOpen(false)} onClick={event => { if (event.target === event.currentTarget) closeMobile(); }}>
      <div className="oe-mobile-panel">
        <div className="oe-brand-row"><Link to="/" className="oe-brand" onClick={closeMobile}><span className="oe-brand-mark">O</span><span className="oe-brand-name">Ontology<span>Evaluation</span></span></Link><button type="button" className="oe-icon-button" aria-label="关闭功能导航" onClick={closeMobile}><Icon name="close" /></button></div>
        <Navigation pathname={pathname} collapsed={false} onNavigate={closeMobile} />
      </div>
    </dialog>
  </div>;
}
