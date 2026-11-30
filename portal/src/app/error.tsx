import { useRevalidator, useRouteError } from "react-router";

export default function ErrorPage() {
  const error = useRouteError();
  const { revalidate, state } = useRevalidator();
  return <div role="alert" className="aw aw-panel">
    <h2>页面暂时无法加载</h2>
    <p>{error instanceof Error ? error.message : "请稍后重试，或通过导航返回。"}</p>
    <div><button disabled={state !== "idle"} onClick={() => void revalidate()}>重新加载</button></div>
  </div>;
}
