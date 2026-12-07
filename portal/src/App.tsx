import { Sidebar } from "./components/sidebar/Sidebar";
import "./App.css";

function App() {
  return (
    <div className="app-shell">
      <Sidebar />
      <main className="app-content" />
    </div>
  );
}

export default App;
