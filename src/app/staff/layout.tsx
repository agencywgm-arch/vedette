import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Staff — Vedette",
  robots: { index: false, follow: false, nocache: true },
  // lets the dashboard be added to the home screen as its own app, which iPhones need for notifications
  manifest: "/staff.webmanifest",
  appleWebApp: { capable: true, title: "Vedette Staff", statusBarStyle: "black-translucent" },
};

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <div className="staff-root">{children}</div>;
}
