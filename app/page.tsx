import { headers } from "next/headers";
import { isLocalHost } from "../lib/local-access";
import { historyData } from "../lib/monitor/history";
import Dashboard from "./dashboard";
import Remote from "./remote";

export default async function Page() {
  const host = (await headers()).get("host");
  if (isLocalHost(host)) return <Dashboard {...historyData} />;
  return <Remote updated={historyData.updated} />;
}
