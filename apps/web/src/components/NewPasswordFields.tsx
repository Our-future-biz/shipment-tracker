"use client";

import { Input } from "antd";
import { PASSWORD_RULES } from "@/lib/password";
import { HINT, LABEL_TEXT } from "@/styles/ui";

interface NewPasswordFieldsProps {
  /** The account's, for a password manager to file the password with. */
  email: string;
  password: string;
  again: string;
  onPassword: (value: string) => void;
  onAgain: (value: string) => void;
  /** What is still wrong (lib/password), so why it cannot be saved: in red once both are typed. */
  problem: string | null;
}

/** A new password, typed twice, with its rules. */
export function NewPasswordFields({ email, password, again, onPassword, onAgain, problem }: NewPasswordFieldsProps) {
  return (
    <>
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <div>
        <label htmlFor="new-password" className={LABEL_TEXT}>
          New password
        </label>
        <Input.Password id="new-password" className="mt-1" autoComplete="new-password" value={password} onChange={(e) => onPassword(e.target.value)} />
        <p className={`${HINT} m-0 mt-1`}>{PASSWORD_RULES}</p>
      </div>
      <div>
        <label htmlFor="new-password-again" className={LABEL_TEXT}>
          New password again
        </label>
        <Input.Password id="new-password-again" className="mt-1" autoComplete="new-password" value={again} onChange={(e) => onAgain(e.target.value)} />
      </div>
      {problem && (
        <p className={password && again ? "m-0 text-[13px] text-red-600" : `${HINT} m-0`} role="status">
          {password && again ? problem : "Type the new password in both fields to save it."}
        </p>
      )}
    </>
  );
}
