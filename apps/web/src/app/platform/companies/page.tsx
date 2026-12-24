"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Modal, Form, Input } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { Table } from "@/components/Table";
import { PlusOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { useAuth } from "@/lib/auth/AuthContext";
import { usePlatformCompanies, type CompanyRow } from "@/hooks/useUserAdmin";
import { useToast } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { CARD, HINT, LABEL_TEXT, PAGE_SUBTITLE, PAGE_TITLE } from "@/styles/ui";

export default function PlatformCompaniesPage() {
  const { user } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { companies, isLoading, error, reload, provisionCompany, isProvisioning } = usePlatformCompanies();
  const [addOpen, setAddOpen] = useState(false);
  const [form] = Form.useForm();

  if (user?.role !== "superadmin") {
    return <div className="p-6 text-sm text-slate-500">This area is restricted to platform administrators.</div>;
  }

  const submit = async () => {
    // antd marks the invalid fields itself; a failed check just stops here.
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    try {
      await provisionCompany({
        companyName: v.companyName,
        companySlug: v.companySlug,
        adminEmail: v.adminEmail,
        adminPassword: v.adminPassword,
        adminName: v.adminName ?? "",
      });
      toast.success(`Company ${v.companyName} created`);
      form.resetFields();
      setAddOpen(false);
    } catch (err) {
      toast.error(`Failed to create the company: ${apiErrorMessage(err)}`);
    }
  };

  // Closed without a save, the dialog keeps nothing for the next company - not the password either. It
  // stays while the save is on its way: a refusal then finds what was typed.
  const closeAdd = () => {
    if (isProvisioning) return;
    form.resetFields();
    setAddOpen(false);
  };

  const columns: ColumnsType<CompanyRow> = [
    { title: "Company", dataIndex: "name", render: (v: string) => <span className="font-medium text-slate-900">{v}</span> },
    { title: "Slug", dataIndex: "slug", render: (v: string) => <span className="tabular-nums text-xs text-slate-500">{v}</span> },
    { title: "Created", dataIndex: "createdAt", width: 140, render: (v: string) => v?.slice(0, 10) ?? "—" },
    {
      title: "",
      key: "actions",
      width: 130,
      render: (_: unknown, r) => (
        <Button size="small" onClick={() => router.push(`/platform/companies/${r.id}`)}>
          Manage users
        </Button>
      ),
    },
  ];

  return (
    <div className="p-6 max-w-5xl">
      <div className="flex items-center justify-between mb-1">
        <h1 className={PAGE_TITLE}>Companies</h1>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
          New Company
        </Button>
      </div>
      <p className={`${PAGE_SUBTITLE} mb-4`}>Every company on the platform. Only platform administrators see this.</p>

      <div className={`${CARD} p-2`}>
        <Table<CompanyRow>
          size="small"
          // On a narrow screen the table scrolls sideways, its titles with it, rather than run out of the card.
          scroll={{ x: 560 }}
          rowKey="id"
          loading={isLoading}
          dataSource={companies}
          columns={columns}
          pagination={false}
          onRow={(r) => ({ onClick: () => router.push(`/platform/companies/${r.id}`), className: "cursor-pointer" })}
          locale={{ emptyText: error ? <LoadFailed what="the companies" error={apiErrorMessage(error)} onRetry={reload} /> : "No companies yet" }}
        />
      </div>

      <Modal open={addOpen} onCancel={closeAdd} onOk={submit} confirmLoading={isProvisioning} title="New Company" okText="Create company" width={520} destroyOnHidden>
        <p className={`${HINT} mb-3 pt-1`}>Creates the company and its first admin. That admin then adds their own users.</p>
        <Form form={form} layout="vertical">
          <div className="grid grid-cols-2 gap-x-4">
            <Form.Item name="companyName" label="Company name" rules={[{ required: true, message: "Required" }]}>
              <Input placeholder="Acme Logistics" />
            </Form.Item>
            <Form.Item name="companySlug" label="Slug" rules={[{ required: true, pattern: /^[a-z0-9-]+$/, message: "lowercase letters, numbers, hyphens" }]}>
              <Input placeholder="acme" />
            </Form.Item>
          </div>
          <div className={`${LABEL_TEXT} mb-2`}>First admin</div>
          <Form.Item name="adminName" label="Admin name">
            <Input />
          </Form.Item>
          <div className="grid grid-cols-2 gap-x-4">
            <Form.Item name="adminEmail" label="Admin email" rules={[{ required: true, type: "email", message: "Valid email required" }]}>
              <Input />
            </Form.Item>
            <Form.Item name="adminPassword" label="Admin password" rules={[{ required: true, min: 12, message: "At least 12 characters" }]}>
              <Input.Password />
            </Form.Item>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
