import { Outlet, ScrollRestoration, useNavigation } from "react-router";
import { AppShell } from "@/components/app-shell";
import Loading from "./loading";

export default function RootLayout() {
  const { state } = useNavigation();
  return <AppShell>
    {state !== "idle" && <Loading />}
    <Outlet />
    <ScrollRestoration />
  </AppShell>;
}
