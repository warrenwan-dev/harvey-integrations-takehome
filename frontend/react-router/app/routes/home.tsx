import type { Route } from "./+types/home";
import { BackendStatus } from "../backend-status";
import { Welcome } from "../welcome/welcome";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "New React Router App" },
    { name: "description", content: "Welcome to React Router!" },
  ];
}

export default function Home() {
  return (
    <>
      <div className="px-4 pt-4">
        <BackendStatus />
      </div>
      <Welcome />
    </>
  );
}
