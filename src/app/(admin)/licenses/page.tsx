import { redirect } from "next/navigation";

/** Self-hosted fork: the pricing and license page is removed. */
export default function LicensesPage() {
	redirect("/admin");
}
