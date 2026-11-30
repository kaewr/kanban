import { redirect } from "next/navigation";
import { ROUTES } from "@/lib/routes";

// The presets page moved out of /admin so unit heads can use it too (BR-64).
export default function OldTaskTitlesPage() {
  redirect(ROUTES.adminTaskTitles);
}
