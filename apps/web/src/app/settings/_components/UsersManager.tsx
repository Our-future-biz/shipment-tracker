"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Modal, Form, Input, Select } from "antd";
import { Table } from "@/components/Table";
import { PlusOutlined, EditOutlined, StopOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { useToast } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { WarningConfirm } from "@/components/finance/ReleasePaymentWarning";
import { useHandledByCount } from "@/hooks/useShipmentManagerActions";
import { useAbsences } from "@/hooks/useAbsences";
import { businessToday } from "@/lib/date";
import { handledByJobsHref, handledByWarning, HANDLED_BY_COUNT_NOT_READ, HANDLES_NO_JOB } from "@/lib/managerActions";
import { Badge, type Tone } from "@/components/Badge";
import { SectionCard } from "@/components/SectionCard";
import { EMPTY, HINT, LINK, LINK_PLAIN } from "@/styles/ui";
import type { ManagedUser, NewUserInput, UpdateUserInput } from "@/hooks/useUserAdmin";
import type { Department, Branch } from "@/hooks/useOrgUnits";
import { userActionRefusals } from "../_lib/userRules";
import { awaySummary } from "../_lib/absences";
import { AwayDialog } from "./AwayDialog";

// The role marks in the app's badge tones: the administrators in indigo, managers amber, users grey.
const ROLE_TONE: Record<string, Tone> = { superadmin: "i", admin: "i", manager: "a", user: "", warehouse: "b" };
// What each role is, said under the role field (a warehouse account sees nothing but floor mode).
// Test Council S4-Q1: the hint said "no jobs, prices or customers" while the server let the role do all
// a plain user may in Warehouse Concept, and the floor shows the cargo's job and customer. The server
// now holds the role to floor mode's own calls (api lib/warehouseFloor); the hint says what is true.
const ROLE_HINT: Record<string, string> = {
  warehouse:
    "A warehouse hand's account: the warehouse's floor mode on a phone only, once the company works in Warehouse Concept — stamps, receipts, tallies, re-weighs, exceptions, photos, the PIN check and the stock count. It sees the job number and customer of the cargo it handles, but no prices, invoices or money lines and nothing else of the app. It cannot be picked as a manager, a Person in Charge or a cover.",
};

// The roles a user may report to: the server's MANAGES (apps/api/services/auth/services/auth.service.ts),
// which refuses anyone else as "Reports to". apps/web has no shared copy of it - keep the two in step.
const MANAGES: readonly string[] = ["superadmin", "admin", "manager"];
const NO_LONGER_MANAGER = "(no longer a manager)";

export function UsersManager({
  users,
  isLoading,
  allowedRoles,
  currentUserId,
  currentUserRole,
  orgUnits,
  handledByWarning: warnOfJobs = false,
  away: showAway = false,
  createUser,
  updateUser,
  deleteUser,
}: {
  users: ManagedUser[];
  isLoading: boolean;
  allowedRoles: string[]; // roles this actor may assign
  currentUserId: string;
  // The actor's role: what the server would refuse them on a row is not offered (userRules).
  currentUserRole: string;
  // The company's departments and branches; when given, users can be assigned to them, and to
  // the manager they report to (a manager or admin of the company), who gets the user's discount
  // inquiries in Sales.
  orgUnits?: { departments: Department[]; branches: Branch[] };
  // Before a user is deactivated, say how many active jobs still name them in Handled By and Holiday Cover
  // (Council Outlay 11, D13). Only where the users are the signed-in user's own company's: the count is read
  // in that company, so the platform's list of another company's users must not ask for it.
  handledByWarning?: boolean;
  // Who is away, and when (Council Outlay 11, D12): the current or next absence of each user, each
  // to be recorded, changed or deleted. Only where the users are the signed-in user's own company's:
  // the absences are read in that company.
  away?: boolean;
  createUser: (input: NewUserInput) => Promise<unknown>;
  updateUser: (args: { id: string; input: UpdateUserInput }) => Promise<unknown>;
  deleteUser: (id: string) => Promise<unknown>;
}) {
  const toast = useToast();
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ManagedUser | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<ManagedUser | null>(null);
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [today] = useState(businessToday);
  // From today on: whoever is away now, and the absences to come.
  const absences = useAbsences({ since: today }, showAway);
  const [awayTarget, setAwayTarget] = useState<ManagedUser | null>(null);
  // Read when the dialog opens. It never holds the deactivation up: the jobs stay with the person until handed over.
  const handles = useHandledByCount(deactivateTarget?.email, warnOfJobs && !!deactivateTarget);
  const handlesWarning = handles.count ? handledByWarning(handles.count) : null;
  const handlesHref = deactivateTarget && handles.count ? handledByJobsHref(deactivateTarget.email, handles.count) : null;
  const refusalsFor = (target: ManagedUser) => userActionRefusals({ id: currentUserId, role: currentUserRole }, target);
  const roleRefusal = editTarget ? refusalsFor(editTarget).editRole : null;
  const [addForm] = Form.useForm();
  const [editForm] = Form.useForm();

  const roleOptions = allowedRoles.map((r) => ({ value: r, label: r, title: ROLE_HINT[r] }));
  const departmentOptions = (orgUnits?.departments ?? []).map((d) => ({ value: d.id, label: d.name }));
  const branchOptions = (orgUnits?.branches ?? []).map((b) => ({ value: b.id, label: `${b.name} (${b.country})` }));
  const managerOptions = users.filter((u) => MANAGES.includes(u.role)).map((u) => ({ value: u.id, label: u.displayName || u.email }));
  const unitName = (options: { value: string; label: string }[], id: string | null) =>
    options.find((o) => o.value === id)?.label ?? <span className={EMPTY}>—</span>;
  // A user may still report to somebody who was since demoted or removed: named for what they are
  // now, never by a bare id.
  const formerManager = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? `${u.displayName || u.email} ${NO_LONGER_MANAGER}` : NO_LONGER_MANAGER;
  };
  const reportsToName = (id: string | null) =>
    !id || managerOptions.some((o) => o.value === id) ? unitName(managerOptions, id) : <span className="text-slate-400">{formerManager(id)}</span>;
  // The managers to pick from - never the user themselves - and the one they report to now, when
  // that is no longer a manager: shown, but not to be picked again.
  const current = editTarget?.reportsToUserId ?? null;
  const reportsToOptions = [
    ...managerOptions.filter((o) => o.value !== editTarget?.id),
    ...(current && !managerOptions.some((o) => o.value === current) ? [{ value: current, label: formerManager(current), disabled: true }] : []),
  ];

  const orgUnitFields = orgUnits && (
    <>
      <Form.Item name="departmentId" label="Department">
        <Select options={departmentOptions} allowClear placeholder="Not assigned" />
      </Form.Item>
      <Form.Item name="branchId" label="Branch">
        <Select options={branchOptions} allowClear placeholder="Not assigned" />
      </Form.Item>
    </>
  );
  // Who the user reports to: never themselves. Asked only when editing (the user exists by then).
  const reportsToField = orgUnits && (
    <Form.Item name="reportsToUserId" label="Reports to" extra="Gets this user's discount inquiries in Sales; the admins are told when nobody is set.">
      <Select options={reportsToOptions} allowClear showSearch optionFilterProp="label" placeholder="Nobody" />
    </Form.Item>
  );
  // A cleared select yields undefined; the API needs an explicit null to unassign.
  const placement = (v: { departmentId?: string; branchId?: string }) =>
    orgUnits ? { departmentId: v.departmentId ?? null, branchId: v.branchId ?? null } : {};

  const submitAdd = async () => {
    const v = await addForm.validateFields();
    setSaving(true);
    try {
      await createUser({ email: v.email, password: v.password, displayName: v.displayName ?? "", role: v.role, ...placement(v) });
      toast.success("User created");
      addForm.resetFields();
      setAddOpen(false);
    } catch (err) {
      toast.error(`Failed to create user: ${apiErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const submitEdit = async () => {
    if (!editTarget) return;
    const v = await editForm.validateFields();
    setSaving(true);
    try {
      const input: UpdateUserInput = { displayName: v.displayName, ...placement(v) };
      // Reports to is sent only when it changes: the server checks it again, and a manager who was
      // demoted or removed since would refuse every other edit of the user.
      const reportsTo: string | null = v.reportsToUserId ?? null;
      if (orgUnits && reportsTo !== (editTarget.reportsToUserId ?? null)) input.reportsToUserId = reportsTo;
      // Send the role only when it changes: the API refuses a role "change" on your own
      // account and on superadmins, even to the same value.
      if (v.role !== editTarget.role) input.role = v.role;
      if (v.password) input.password = v.password;
      await updateUser({ id: editTarget.id, input });
      toast.success("User updated");
      setEditTarget(null);
    } catch (err) {
      toast.error(`Failed to update user: ${apiErrorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  // A refusal (a manager deactivating another manager, say) is shown in the server's words, and the
  // dialog stays open; it can't be closed while the request is on its way.
  const confirmDeactivate = async () => {
    if (!deactivateTarget) return;
    setDeactivating(true);
    try {
      await deleteUser(deactivateTarget.id);
      toast.success("User deactivated");
      setDeactivateTarget(null);
    } catch (err) {
      toast.error(`Failed to deactivate the user: ${apiErrorMessage(err)}`);
    } finally {
      setDeactivating(false);
    }
  };

  const columns: ColumnsType<ManagedUser> = [
    { title: "Name", dataIndex: "displayName", render: (v: string) => v || <span className={EMPTY}>—</span> },
    { title: "Email", dataIndex: "email", render: (v: string) => <span className="tabular-nums text-xs">{v}</span> },
    { title: "Role", dataIndex: "role", width: 130, render: (v: string) => <Badge tone={ROLE_TONE[v] ?? ""}>{v}</Badge> },
    ...(orgUnits
      ? [
          { title: "Department", dataIndex: "departmentId", render: (v: string | null) => unitName(departmentOptions, v) },
          { title: "Branch", dataIndex: "branchId", render: (v: string | null) => unitName(branchOptions, v) },
          { title: "Reports to", dataIndex: "reportsToUserId", render: (v: string | null) => reportsToName(v) },
        ]
      : []),
    ...(showAway
      ? [
          {
            title: "Away",
            key: "away",
            width: 200,
            render: (_: unknown, r: ManagedUser) => {
              const summary = awaySummary(absences.absences, r.id, today);
              return (
                <div className="flex flex-col items-start text-[12px] leading-4">
                  {absences.isError ? (
                    <span className="text-slate-400" title="The absences could not be read">
                      –
                    </span>
                  ) : summary ? (
                    <>
                      <span className={`font-medium tabular-nums ${summary.now ? "text-amber-700" : "text-slate-700"}`}>{summary.text}</span>
                      <span className="text-slate-500">{summary.cover}</span>
                    </>
                  ) : (
                    !absences.isLoading && <span className={EMPTY}>—</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setAwayTarget(r)}
                    aria-label={`Absences of ${r.email}`}
                    className={`p-0 mt-0.5 border-none bg-transparent cursor-pointer text-[12px] ${LINK_PLAIN}`}
                  >
                    {summary ? "Absences…" : "Record…"}
                  </button>
                </div>
              );
            },
          },
        ]
      : []),
    {
      title: "",
      key: "actions",
      width: 110,
      render: (_: unknown, r) => {
        const refused = refusalsFor(r);
        return (
          <div className="flex justify-end gap-1">
            <Button
              type="text"
              size="small"
              icon={<EditOutlined />}
              disabled={!!refused.edit}
              title={refused.edit ?? "Edit"}
              aria-label={`Edit ${r.email}`}
              onClick={() => {
                setEditTarget(r);
                editForm.setFieldsValue({
                  displayName: r.displayName,
                  role: r.role,
                  password: "",
                  departmentId: r.departmentId ?? undefined,
                  branchId: r.branchId ?? undefined,
                  reportsToUserId: r.reportsToUserId ?? undefined,
                });
              }}
            />
            <Button
              type="text"
              size="small"
              danger
              icon={<StopOutlined />}
              disabled={!!refused.deactivate}
              title={refused.deactivate ?? "Deactivate"}
              aria-label={`Deactivate ${r.email}`}
              onClick={() => setDeactivateTarget(r)}
            />
          </div>
        );
      },
    },
  ];

  return (
    <>
      <SectionCard
        title={`Users (${users.length})`}
        bodyClassName="p-2"
        extra={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
            Add User
          </Button>
        }
      >
        <Table<ManagedUser>
          size="small"
          rowKey="id"
          loading={isLoading}
          dataSource={users}
          columns={columns}
          pagination={false}
          locale={{ emptyText: "No users yet" }}
        />
      </SectionCard>

      <Modal open={addOpen} onCancel={() => setAddOpen(false)} onOk={submitAdd} confirmLoading={saving} title="Add User" okText="Create" destroyOnHidden>
        <Form form={addForm} layout="vertical" initialValues={{ role: "user" }} className="pt-2">
          <Form.Item name="displayName" label="Name">
            <Input />
          </Form.Item>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: "email", message: "Valid email required" }]}>
            <Input />
          </Form.Item>
          <Form.Item name="password" label="Password" rules={[{ required: true, min: 12, message: "At least 12 characters" }]}>
            <Input.Password />
          </Form.Item>
          <Form.Item name="role" label="Role">
            <Select options={roleOptions} />
          </Form.Item>
          {orgUnitFields}
        </Form>
      </Modal>

      <Modal open={!!editTarget} onCancel={() => setEditTarget(null)} onOk={submitEdit} confirmLoading={saving} title={`Edit ${editTarget?.email ?? ""}`} okText="Save" destroyOnHidden>
        <Form form={editForm} layout="vertical" className="pt-2">
          <Form.Item name="displayName" label="Name">
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Role">
            <Select options={roleOptions} disabled={!!roleRefusal} title={roleRefusal ?? undefined} />
          </Form.Item>
          {orgUnitFields}
          {reportsToField}
          <Form.Item name="password" label="New password (leave blank to keep)" rules={[{ min: 12, message: "At least 12 characters" }]}>
            <Input.Password placeholder="••••••••" />
          </Form.Item>
        </Form>
      </Modal>

      <AwayDialog
        open={!!awayTarget}
        person={awayTarget ? { id: awayTarget.id, name: awayTarget.displayName || awayTarget.email } : null}
        self={!!awayTarget && awayTarget.id === currentUserId}
        onClose={() => setAwayTarget(null)}
      />

      {/* The app's confirmation, with room for the jobs the person still handles (D13): a warning, never a stop. */}
      <WarningConfirm
        open={!!deactivateTarget}
        onClose={() => !deactivating && setDeactivateTarget(null)}
        onConfirm={confirmDeactivate}
        loading={deactivating}
        title="Deactivate user"
        description={`Deactivate ${deactivateTarget?.email}? They will no longer be able to log in.`}
        confirmLabel="Deactivate"
        warnedLabel="Deactivate"
        warned={!!handlesWarning}
        danger
        width={warnOfJobs ? 460 : 380}
      >
        {warnOfJobs && deactivateTarget && (
          <div aria-live="polite">
            {handles.isLoading ? (
              <div className={HINT}>Checking the jobs this person handles…</div>
            ) : handles.isError || !handles.count ? (
              <div className="text-[13px] font-medium text-amber-700">{HANDLED_BY_COUNT_NOT_READ}.</div>
            ) : handlesWarning ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
                {handlesWarning}.{" "}
                {handlesHref && (
                  <Link href={handlesHref} className={LINK} target="_blank">
                    Open the Team tab on Shipments → Managers (Hand over all on their row)
                  </Link>
                )}
              </div>
            ) : (
              <div className={HINT}>{HANDLES_NO_JOB}</div>
            )}
          </div>
        )}
      </WarningConfirm>
    </>
  );
}
