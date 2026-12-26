import { redirect } from "next/navigation";

/** Self-hosted fork: the checkout page is removed. */
export default async function LicenseCheckoutPage({ params }: { params: Promise<{ plan: string }> }) {
	await params;
	redirect("/admin");
}
