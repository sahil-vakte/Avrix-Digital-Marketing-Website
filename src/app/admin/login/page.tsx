import type { Metadata } from "next";
import "../brand.css";
import { BrandLogo } from "@/components/admin/BrandLogo";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  const sp = await searchParams;
  return (
    <div className="avrix-workspace avrix-login flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><BrandLogo reverse /></div>
        <div className="avrix-login-card rounded-2xl bg-white p-6 sm:p-8">
          <h1 className="mb-4 font-display text-xl font-bold">Sign in to AVRIX CRM</h1>
          <LoginForm next={sp.next ?? "/admin"} reset={!!sp.reset} />
        </div>
      </div>
    </div>
  );
}
