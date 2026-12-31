"use client";

import { useState } from "react";
import { Form, Input, Button, Alert } from "antd";
import { LockOutlined, MailOutlined } from "@ant-design/icons";
import { useAuth, type CodeAsked } from "@/lib/auth/AuthContext";
import { sessionEndedNoted, unsavedWhenEnded } from "@/lib/auth/pageSession";
import { CARD, HINT, LABEL_TEXT, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";

export const LoginPage = () => {
  const { login, loginWithCode, clearLoginError, loginError, isLoggingIn } = useAuth();
  // A handling agent's second step: the code e-mailed after the right password.
  const [asked, setAsked] = useState<CodeAsked | null>(null);
  const [form] = Form.useForm();
  // Why this page opened, when nobody signed out.
  const [sessionEnded] = useState(sessionEndedNoted);
  const [unsaved] = useState(unsavedWhenEnded);

  const handleSubmit = async (values: { email: string; password: string }) => {
    try {
      setAsked(await login(values.email.trim(), values.password));
      // Login succeeded → AppShell, which now knows the user, leads on
    } catch {
      // error displayed via loginError
    }
  };

  const handleCode = async ({ code }: { code: string }) => {
    if (!asked) return;
    try {
      await loginWithCode(asked.token, code);
    } catch {
      // error displayed via loginError
    }
  };
  const startAgain = () => {
    setAsked(null);
    clearLoginError();
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className={`w-full max-w-[380px] ${CARD} p-8`}>
        {/* Logo + Title */}
        <div className="text-center mb-7">
          <div className="w-11 h-11 bg-indigo-600 rounded-lg inline-flex items-center justify-center text-white font-bold text-base mb-3.5">
            ST
          </div>
          <h1 className={`${PAGE_TITLE} mb-1`}>
            Shipment Tracker
          </h1>
          <div className={PAGE_SUBTITLE}>Sign in to your account</div>
        </div>

        {sessionEnded && !loginError && (
          <Alert
            message={`You were signed out because your sign-in is no longer valid. Please sign in again.${unsaved ? " Your last change may not have been saved: check it once you are signed in." : ""}`}
            type={unsaved ? "warning" : "info"}
            showIcon
            className="mb-5"
          />
        )}

        {loginError && (
          <Alert
            message={loginError}
            type="error"
            showIcon
            className="mb-5"
          />
        )}

        {asked && (
          <Form layout="vertical" onFinish={handleCode} requiredMark={false}>
            <p className="mt-0 mb-4 text-[13px] text-slate-700">We sent a 6-digit code to {asked.sentTo}. It is valid for 10 minutes.</p>
            <Form.Item name="code" label={<span className={LABEL_TEXT}>Code from the e-mail</span>} rules={[{ required: true, message: "Please enter the code" }]}>
              <Input inputMode="numeric" autoComplete="one-time-code" maxLength={10} autoFocus size="large" />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={isLoggingIn} block size="large">
              Sign In
            </Button>
            <Button type="link" onClick={startAgain} disabled={isLoggingIn} block className="mt-2">
              Back, or send a new code
            </Button>
          </Form>
        )}

        <Form form={form} layout="vertical" onFinish={handleSubmit} requiredMark={false} hidden={!!asked}>
          <Form.Item
            name="email"
            label={<span className={LABEL_TEXT}>Email</span>}
            rules={[{ required: true, message: "Please enter your email" }, { type: "email", message: "Invalid email" }]}
          >
            <Input
              prefix={<MailOutlined className="text-slate-400" />}
              placeholder="you@company.com"
              autoComplete="email"
              autoFocus
              size="large"
            />
          </Form.Item>

          <Form.Item
            name="password"
            label={<span className={LABEL_TEXT}>Password</span>}
            rules={[{ required: true, message: "Please enter your password" }]}
          >
            <Input.Password
              prefix={<LockOutlined className="text-slate-400" />}
              placeholder="Enter password"
              autoComplete="current-password"
              size="large"
            />
          </Form.Item>

          <Form.Item className="!mb-0 !mt-2">
            <Button
              type="primary"
              htmlType="submit"
              loading={isLoggingIn}
              block
              size="large"
            >
              Sign In
            </Button>
          </Form.Item>
        </Form>

        <div className={`text-center mt-5 ${HINT}`}>
          Shipment Operations System
        </div>
      </div>
    </div>
  );
};
