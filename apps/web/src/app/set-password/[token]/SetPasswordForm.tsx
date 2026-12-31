"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Spin } from "antd";
import { NewPasswordFields } from "@/components/NewPasswordFields";
import { usePasswordLink } from "@/hooks/usePasswordLink";
import { apiErrorMessage, isNotFound } from "@/lib/api";
import { newPasswordProblem } from "@/lib/password";
import { BTN_PRIMARY, CARD, HINT, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";

const Frame = ({ children }: { children: ReactNode }) => (
  <main className="flex min-h-screen items-start justify-center bg-slate-50 px-4 py-10">
    <div className={`${CARD} w-full max-w-[400px] p-6`}>{children}</div>
  </main>
);

// Whose account the link is for, then the new password twice. The link works once; the agent then signs in with it.
export function SetPasswordForm({ token }: { token: string }) {
  const { link, isLoading, error, refetch, use } = usePasswordLink(token);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");

  if (isLoading) {
    return (
      <Frame>
        <div className="py-8 text-center">
          <Spin />
        </div>
      </Frame>
    );
  }
  if (use.isSuccess) {
    return (
      <Frame>
        <h1 className={`${PAGE_TITLE} mb-1`}>Your password is set</h1>
        <p className={`${PAGE_SUBTITLE} mb-4`}>Sign in to the agent portal with {link?.email} and your new password.</p>
        <Link href="/login" className={BTN_PRIMARY}>
          Sign in
        </Link>
      </Frame>
    );
  }
  if (!link) {
    return (
      <Frame>
        <h1 className={`${PAGE_TITLE} mb-3`}>Set your password</h1>
        <Alert type={isNotFound(error) ? "warning" : "error"} showIcon message={apiErrorMessage(error)} />
        {!isNotFound(error) && (
          <Button className="mt-4" onClick={() => void refetch()}>
            Try again
          </Button>
        )}
      </Frame>
    );
  }

  const problem = newPasswordProblem(password, again, link.email);
  return (
    <Frame>
      <h1 className={`${PAGE_TITLE} mb-1`}>Set your password</h1>
      <p className={`${PAGE_SUBTITLE} mb-4 [overflow-wrap:anywhere]`}>
        Agent portal{link.ourCompany ? ` of ${link.ourCompany}` : ""}, account {link.email}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!problem && !use.isPending) use.mutate(password);
        }}
        className="flex flex-col gap-3"
      >
        <NewPasswordFields email={link.email} password={password} again={again} onPassword={setPassword} onAgain={setAgain} problem={problem} />
        {use.isError && <Alert type="error" showIcon message={apiErrorMessage(use.error)} />}
        <Button type="primary" size="large" htmlType="submit" block loading={use.isPending} disabled={!!problem}>
          Save password
        </Button>
        <p className={`${HINT} m-0`}>We never see your password and never ask for it.</p>
      </form>
    </Frame>
  );
}
