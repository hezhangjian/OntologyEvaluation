import { Outlet } from "react-router";
import "./cases.css";

export default function CasesLayout() {
  return <div className="case-workspace"><Outlet /></div>;
}
