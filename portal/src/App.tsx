import { AppHeader } from "./components/app-header/AppHeader";
import { Sidebar } from "./components/sidebar/Sidebar";
import "./App.css";

function App() {
  return (
    <div className="app-shell">
      <Sidebar />
      <div className="app-workspace">
        <AppHeader />
        <main className="app-content" />
      </div>
    </div>
  );
}

export default App;
