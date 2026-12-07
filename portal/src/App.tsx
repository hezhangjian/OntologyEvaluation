import { LanguageToggle } from "./components/language-toggle/LanguageToggle";
import { Sidebar } from "./components/sidebar/Sidebar";
import "./App.css";

function App() {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-workspace">
        <header className="app-header">
          <LanguageToggle />
        </header>
        <main className="app-content" />
      </div>
    </div>
  );
}

export default App;
