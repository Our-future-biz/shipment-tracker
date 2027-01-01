"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Modal, Form, Input, Select } from "antd";
import { LoadFailed } from "@/components/LoadFailed";
import { SearchSelect } from "@/components/SearchSelect";
import { Table } from "@/components/Table";
import { PlusOutlined, EditOutlined, KeyOutlined, StopOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { useToast } from "@/lib/toast";
import { apiErrorMessage } from "@/lib/api";
import { WarningConfirm } from "@/components/finance/ReleasePaymentWarning";
import { useHandledByCount } from "@/hooks/useShipmentManagerActions";
import { useAbsences } from "@/hooks/useAbsences";
import { accessWords } from "@/lib/agentAccess";
import { AGENT_ROLE, isAgentAccount } from "@/lib/agentAccount";
import { businessToday } from "@/lib/date";
import { foldIncludesWords } from "@/lib/fold";
import { sortedUsers, userMatches, warehouseRoleWarning } from "@/lib/people";
import { handledByJobsHref, handledByWarning, HANDLED_BY_COUNT_NOT_READ, HANDLES_NO_JOB } from "@/lib/managerActions";
import { Badge, type Tone } from "@/components/Badge";
import { SectionCard } from "@/components/SectionCard";
import { EMPTY, HINT, LINK, LINK_PLAIN } from "@/styles/ui";
import type { ManagedUser, NewUserInput, UpdateUserInput } from "@/hooks/useUserAdmin";
import type { services } from "@/lib/api/client";
import type { UserOrgUnits } from "@/hooks/useUserOrgUnits";
import { userChanges } from "../_lib/userEdit";
import { userActionRefusals } from "../_lib/userRules";
import { awaySummary } from "../_lib/absences";
import { AgentCompanyName, AgentCompanySelect } from "@/components/AgentCompanySelect";
import { AwayDialog } from "./AwayDialog";
import { PasswordLinkDialog } from "./PasswordLinkDialog";

// The role marks in the app's badge tones: the administrators in indigo, managers amber, users grey.
const ROLE_TONE: Record<string, Tone> = { superadmin: "i", admin: "i", manager: "a", user: "", warehouse: "b", agent: "g" };
// What each role is, said under the role field (a warehouse account sees nothing but floor mode).
// Test Council S4-Q1: the hint said "no jobs, prices or customers" while the server let the role do all
// a plain user may in Warehouse, and the floor shows the cargo's job and customer. The server
// now holds the role to floor mode's own calls (api lib/warehouseFloor); the hint says what is true.
const ROLE_HINT: Record<string, string> = {
  warehouse:
    "A warehouse hand's account: the warehouse's floor mode on a phone only — stamps, receipts, tallies, re-weighs, exceptions, photos, the PIN check and the stock count. It sees the job number and customer of the cargo it handles, but no prices, invoices or money lines and nothing else of the app. It cannot be picked as a manager, a Person in Charge or a cover.",
  agent:
    "The account of a handling agent, a person of another company: the agent portal only. It sees nothing else of the app and cannot be picked as a manager, a Person in Charge or a cover, nor tagged in a chat.",
};

// The roles a user may report to: the server's MANAGES (apps/api/services/auth/services/auth.service.ts),
// which refuses anyone else as "Reports to". apps/web has no shared copy of it - keep the two in step.
const MANAGES: readonly string[] = ["superadmin", "admin", "manager"];
const NO_LONGER_MANAGER = "(no longer a manager)";

// How the list of a column or a field stands while the unit a user has is not in it.
interface UnitOption {
  value: string;
  label: string;
}
// The departments and branches are found by any part of their name, without accents too.
const findUnit = (input: string, option?: UnitOption) => foldIncludesWords(option?.label ?? "", input);
const UNIT_LOADING = "Loading…";
const UNIT_NOT_READ = "Could not be loaded";
const UNIT_REMOVED = "(removed)";

/** What the count of the jobs naming a person says: the warning with the way to hand them over, that there are none, or that it could not be read. */
function NamedOnJobs({ handles, warning, href }: { handles: ReturnType<typeof useHandledByCount>; warning: string | null; href: string | null }) {
  return (
    <div aria-live="polite">
      {handles.isLoading ? (
        <div className={HINT}>Checking the jobs this person handles…</div>
      ) : handles.isError || !handles.count ? (
        <div className="text-[13px] font-medium text-amber-700">{HANDLED_BY_COUNT_NOT_READ}.</div>
      ) : warning ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          {warning}.{" "}
          {href && (
            <Link href={href} className={LINK} target="_blank">
              Open the Team tab on Shipments → Managers (Hand over all on their row)
            </Link>
          )}
        </div>
      ) : (
        <div className={HINT}>{HANDLES_NO_JOB}</div>
      )}
    </div>
  );
}

/** How an agent's account stands: its password and its last sign-in. */
function AccessLine({ access }: { access: services.AgentAccess }) {
  const { text, warn } = accessWords(access, new Date());
  return <div className={`text-[12px] leading-4 ${warn ? "text-amber-700" : "text-slate-500"}`}>{text}</div>;
}

export function UsersManager({
  users,
  isLoading,
  loadError,
  onReload,
  allowedRoles,
  currentUserId,
  currentUserRole,
  orgUnits,
  handledByWarning: warnOfJobs = false,
  away: showAway = false,
  otherCompany = false,
  createUser,
  updateUser,
  deleteUser,
  makePasswordLink,
}: {
  users: ManagedUser[];
  isLoading: boolean;
  /** Set when the users could not be read at all; `onReload` reads them again. */
  loadError: unknown;
  onReload: () => void;
  allowedRoles: string[]; // roles this actor may assign
  currentUserId: string;
  // The actor's role: what the server would refuse them on a row is not offered (userRules).
  currentUserRole: string;
  // The company's departments and branches; when given, users can be assigned to them, and to
  // the manager they report to (a manager or admin of the company), who gets the user's discount
  // inquiries in Sales.
  orgUnits?: UserOrgUnits;
  // Before a user is deactivated, say how many active jobs still name them in Handled By and Holiday Cover
  // (Council Outlay 11, D13). Only where the users are the signed-in user's own company's: the count is read
  // in that company, so the platform's list of another company's users must not ask for it.
  handledByWarning?: boolean;
  // Who is away, and when (Council Outlay 11, D12): the current or next absence of each user, each
  // to be recorded, changed or deleted. Only where the users are the signed-in user's own company's:
  // the absences are read in that company.
  away?: boolean;
  // The users are of another company than the signed-in user works as now: an agent's company is in that company's
  // Customer Database, which is not the one read here, so it is neither looked up nor picked.
  otherCompany?: boolean;
  createUser: (input: NewUserInput) => Promise<{ passwordLink: services.PasswordLinkMade | null }>;
  updateUser: (args: { id: string; input: UpdateUserInput }) => Promise<unknown>;
  deleteUser: (id: string) => Promise<unknown>;
  /** A new one-time link for a handling agent to set its own password; the one it had stops working. */
  makePasswordLink: (id: string) => Promise<services.PasswordLinkMade>;
}) {
  const toast = useToast();
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ManagedUser | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<ManagedUser | null>(null);
  const [saving, setSaving] = useState(false);
  const [deactivating, setDeactivating] = useState(false);
  const [linkTarget, setLinkTarget] = useState<ManagedUser | null>(null);
  const [linking, setLinking] = useState(false);
  const [linkMade, setLinkMade] = useState<{ email: string; link: services.PasswordLinkMade } | null>(null);
  const [today] = useState(businessToday);
  // From today on: whoever is away now, and the absences to come.
  const absences = useAbsences({ since: today }, showAway);
  const [awayTarget, setAwayTarget] = useState<ManagedUser | null>(null);
  // Read when the dialog opens. It never holds the deactivation up: the jobs stay with the person until handed over.
  // An agent handles no job of the company.
  const asksJobs = warnOfJobs && !!deactivateTarget && !isAgentAccount(deactivateTarget);
  const handles = useHandledByCount(deactivateTarget?.email, asksJobs);
  const handlesWarning = handles.count ? handledByWarning(handles.count) : null;
  const handlesHref = deactivateTarget && handles.count ? handledByJobsHref(deactivateTarget.email, handles.count) : null;
  const refusalsFor = (target: ManagedUser) => userActionRefusals({ id: currentUserId, role: currentUserRole }, target);
  const roleRefusal = editTarget ? refusalsFor(editTarget).editRole : null;
  const [addForm] = Form.useForm();
  const [editForm] = Form.useForm();
  // What the open dialog has picked: a unit a colleague removes meanwhile leaves its list, and is said in words too.
  const picked = {
    add: { department: Form.useWatch("departmentId", addForm), branch: Form.useWatch("branchId", addForm) },
    edit: { department: Form.useWatch("departmentId", editForm), branch: Form.useWatch("branchId", editForm) },
  };

  const roleOptionsOf = (roles: string[]) => roles.map((r) => ({ value: r, label: r, title: ROLE_HINT[r] }));
  const addRole: string | undefined = Form.useWatch("role", addForm);
  // Changed to a warehouse account, the person can no longer open the jobs that name them: said, as before a deactivation.
  const editRole: string | undefined = Form.useWatch("role", editForm);
  const asksRoleJobs = warnOfJobs && !!editTarget && editRole === "warehouse" && editTarget.role !== "warehouse";
  const roleHandles = useHandledByCount(editTarget?.email, asksRoleJobs);
  const roleWarning = roleHandles.count ? warehouseRoleWarning(roleHandles.count) : null;
  const roleHref = editTarget && roleHandles.count ? handledByJobsHref(editTarget.email, roleHandles.count) : null;
  // An account never turns into an agent's, nor an agent's into another (the server refuses it).
  const editRoles = isAgentAccount(editTarget) ? [AGENT_ROLE] : allowedRoles.filter((r) => r !== AGENT_ROLE);
  const departmentOptions = (orgUnits?.departments ?? []).map((d) => ({ value: d.id, label: d.name }));
  const branchOptions = (orgUnits?.branches ?? []).map((b) => ({ value: b.id, label: `${b.name} (${b.country})` }));
  const departmentState = orgUnits?.departmentsError ? UNIT_NOT_READ : orgUnits?.departmentsLoading ? UNIT_LOADING : UNIT_REMOVED;
  const branchState = orgUnits?.branchesError ? UNIT_NOT_READ : orgUnits?.branchesLoading ? UNIT_LOADING : UNIT_REMOVED;
  // Picked like everybody in the app: shown by e-mail, listed with the name above it, so two managers of
  // one name are told apart.
  const managers = sortedUsers(users.filter((u) => MANAGES.includes(u.role)));
  const managerOptions = managers.map((u) => ({ value: u.id, label: u.email, name: u.displayName }));
  // A unit a user has that is not in its list is never "—": the list may not have been read.
  const unitName = (options: UnitOption[], id: string | null, state: string) =>
    options.find((o) => o.value === id)?.label ?? (
      <span className={EMPTY} title={id && state === UNIT_NOT_READ ? state : undefined}>
        {!id ? "—" : state === UNIT_NOT_READ ? "–" : state}
      </span>
    );
  // The same for the field: the unit the user has now, said in words instead of its bare id.
  const withCurrent = (options: UnitOption[], id: string | null | undefined, state: string) =>
    id && !options.some((o) => o.value === id) ? [{ value: id, label: state, disabled: true }, ...options] : options;
  // A user may still report to somebody who was since demoted or removed: named for what they are
  // now, never by a bare id.
  const formerManager = (id: string) => {
    const u = users.find((x) => x.id === id);
    return u ? `${u.displayName || u.email} ${NO_LONGER_MANAGER}` : NO_LONGER_MANAGER;
  };
  const managerName = (id: string | null) => {
    const m = managers.find((u) => u.id === id);
    return m ? m.displayName || m.email : null;
  };
  const reportsToName = (id: string | null) => {
    if (!id) return <span className={EMPTY}>—</span>;
    const name = managerName(id);
    return name ? <span title={managers.find((u) => u.id === id)?.email}>{name}</span> : <span className="text-slate-400">{formerManager(id)}</span>;
  };
  // The managers to pick from - never the user themselves - and the one they report to now, when
  // that is no longer a manager: shown, but not to be picked again.
  const current = editTarget?.reportsToUserId ?? null;
  const reportsToOptions = [
    ...managerOptions.filter((o) => o.value !== editTarget?.id),
    ...(current && !managerOptions.some((o) => o.value === current) ? [{ value: current, label: formerManager(current), name: "", disabled: true }] : []),
  ];

  const unitsFailed = orgUnits && [orgUnits.departmentsError ? "the departments" : "", orgUnits.branchesError ? "the branches" : ""].filter(Boolean).join(" and ");
  const unitsLoadFailed = orgUnits && unitsFailed && (
    <LoadFailed what={unitsFailed} error={apiErrorMessage(orgUnits.departmentsError ?? orgUnits.branchesError)} onRetry={orgUnits.retry} />
  );
  const orgUnitFields = (user: ManagedUser | null) => {
    const { department, branch } = user ? picked.edit : picked.add;
    return orgUnits && (
      <>
        {unitsLoadFailed && <div className="mb-3">{unitsLoadFailed}</div>}
        <Form.Item name="departmentId" label="Department">
          <SearchSelect<string, UnitOption> filterOption={findUnit} options={withCurrent(withCurrent(departmentOptions, department, departmentState), user?.departmentId, departmentState)} loading={orgUnits.departmentsLoading} allowClear placeholder="Not assigned" />
        </Form.Item>
        <Form.Item name="branchId" label="Branch">
          <SearchSelect<string, UnitOption> filterOption={findUnit} options={withCurrent(withCurrent(branchOptions, branch, branchState), user?.branchId, branchState)} loading={orgUnits.branchesLoading} allowClear placeholder="Not assigned" />
        </Form.Item>
      </>
    );
  };
  const agentCompanyField = otherCompany ? (
    <div className={`mb-4 ${HINT}`}>To see or change the agent&apos;s company, switch to this company in the header first.</div>
  ) : (
    <Form.Item name="agentCustomerId" label="Agent's company" extra="The handling agent in the Customer Database this person works for." rules={[{ required: true, message: "Choose the agent's company" }]}>
      <AgentCompanySelect handlingAgents />
    </Form.Item>
  );
  // Who the user reports to: never themselves. Asked only when editing (the user exists by then).
  const reportsToField = orgUnits && (
    <Form.Item name="reportsToUserId" label="Reports to" extra="Gets this user's discount inquiries in Sales; the admins are told when nobody is set.">
      <Select
        options={reportsToOptions}
        allowClear
        showSearch
        // By name or e-mail, without accents too.
        filterOption={(input, option) => userMatches({ id: "", email: option?.label ?? "", displayName: option?.name ?? "" }, input)}
        optionRender={(option) => (
          <span className="flex flex-col leading-tight py-0.5 min-w-0">
            <span className="truncate">{option.data.name || option.data.label}</span>
            {option.data.name && <span className="text-[11px] text-slate-500 truncate">{option.data.label}</span>}
          </span>
        )}
        placeholder="Nobody"
      />
    </Form.Item>
  );
  // A cleared select yields undefined; the API needs an explicit null to unassign.
  const placement = (v: { departmentId?: string; branchId?: string }) =>
    orgUnits ? { departmentId: v.departmentId ?? null, branchId: v.branchId ?? null } : {};

  // Closed without a save, the dialog keeps nothing for the next account - not the password either. It
  // stays while the save is on its way: a refusal then finds what was typed.
  const closeAdd = () => {
    if (saving) return;
    addForm.resetFields();
    setAddOpen(false);
  };

  const submitAdd = async () => {
    // Refused, each field says why: no error of the page.
    const v = await addForm.validateFields().catch(() => null);
    if (!v) return;
    setSaving(true);
    try {
      const { passwordLink } = await createUser({ email: v.email, displayName: v.displayName ?? "", role: v.role, ...(v.role === AGENT_ROLE ? { agentCustomerId: v.agentCustomerId } : { password: v.password, ...placement(v) }) });
      if (passwordLink) setLinkMade({ email: v.email, link: passwordLink });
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
    const v = await editForm.validateFields().catch(() => null);
    if (!v) return;
    setSaving(true);
    try {
      await updateUser({ id: editTarget.id, input: userChanges(editTarget, v, !!orgUnits) });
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

  const confirmLink = async () => {
    if (!linkTarget) return;
    setLinking(true);
    try {
      const link = await makePasswordLink(linkTarget.id);
      setLinkMade({ email: linkTarget.email, link });
      setLinkTarget(null);
    } catch (err) {
      toast.error(`No link was made: ${apiErrorMessage(err)}`);
    } finally {
      setLinking(false);
    }
  };

  // Every column of words sorts, in Czech order; a user without one stands last (first when turned round).
  const byText = (get: (u: ManagedUser) => string | null | undefined) => (a: ManagedUser, b: ManagedUser) => {
    const [x, y] = [get(a) ?? "", get(b) ?? ""];
    return Number(!x) - Number(!y) || x.localeCompare(y, "cs", { sensitivity: "base" });
  };
  const labelOf = (options: UnitOption[], id: string | null) => options.find((o) => o.value === id)?.label;
  const columns: ColumnsType<ManagedUser> = [
    {
      title: "Name",
      dataIndex: "displayName",
      // Room for what stands under an agent's name: its company, its password and its last sign-in.
      width: 180,
      sorter: byText((u) => u.displayName || u.email),
      defaultSortOrder: "ascend",
      render: (v: string, r: ManagedUser) => (
        <>
          {v || <span className={EMPTY}>—</span>}
          {r.agentCustomerId && (
            <div className="text-[12px] leading-4 text-slate-500">
              {otherCompany ? "Agent's company: switch to this company to see it" : <AgentCompanyName customerId={r.agentCustomerId} />}
            </div>
          )}
          {r.access && <AccessLine access={r.access} />}
        </>
      ),
    },
    { title: "Email", dataIndex: "email", sorter: byText((u) => u.email), render: (v: string) => <span className="tabular-nums text-xs">{v}</span> },
    { title: "Role", dataIndex: "role", width: 105, sorter: byText((u) => u.role), render: (v: string) => <Badge tone={ROLE_TONE[v] ?? ""}>{v}</Badge> },
    ...(orgUnits
      ? [
          {
            title: "Department",
            dataIndex: "departmentId",
            sorter: byText((u) => labelOf(departmentOptions, u.departmentId)),
            render: (v: string | null) => unitName(departmentOptions, v, departmentState),
          },
          {
            title: "Branch",
            dataIndex: "branchId",
            sorter: byText((u) => labelOf(branchOptions, u.branchId)),
            render: (v: string | null) => unitName(branchOptions, v, branchState),
          },
          {
            title: "Reports to",
            dataIndex: "reportsToUserId",
            sorter: byText((u) => managerName(u.reportsToUserId)),
            render: (v: string | null) => reportsToName(v),
          },
        ]
      : []),
    ...(showAway
      ? [
          {
            title: "Away",
            key: "away",
            width: 150,
            render: (_: unknown, r: ManagedUser) => {
              // An agent is nobody's colleague: no absence of theirs is recorded.
              if (isAgentAccount(r)) return <span className={EMPTY}>—</span>;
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
                  agentCustomerId: r.agentCustomerId ?? undefined,
                });
              }}
            />
            {isAgentAccount(r) && (
              <Button
                type="text"
                size="small"
                icon={<KeyOutlined />}
                disabled={!!refused.edit}
                title={refused.edit ?? "New password link"}
                aria-label={`New password link for ${r.email}`}
                onClick={() => setLinkTarget(r)}
              />
            )}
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
        title={isLoading || loadError ? "Users" : `Users (${users.length})`}
        bodyClassName="p-2"
        extra={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => setAddOpen(true)}>
            Add User
          </Button>
        }
      >
        {unitsLoadFailed && <div className="px-2 pt-1 pb-2">{unitsLoadFailed}</div>}
        <Table<ManagedUser>
          size="small"
          // On a narrow screen the table scrolls sideways, its titles with it, rather than run out of the card.
          scroll={{ x: 520 + (orgUnits ? 220 : 0) + (showAway ? 200 : 0) }}
          rowKey="id"
          loading={isLoading}
          dataSource={users}
          columns={columns}
          pagination={false}
          locale={{ emptyText: loadError ? <LoadFailed what="the users" error={apiErrorMessage(loadError)} onRetry={onReload} /> : "No users yet" }}
        />
      </SectionCard>

      <Modal open={addOpen} onCancel={closeAdd} onOk={submitAdd} confirmLoading={saving} title="Add User" okText="Create" destroyOnHidden>
        <Form form={addForm} layout="vertical" initialValues={{ role: "user" }} className="pt-2">
          <Form.Item name="displayName" label="Name">
            <Input />
          </Form.Item>
          <Form.Item name="email" label="Email" rules={[{ required: true, type: "email", message: "Valid email required" }]}>
            <Input />
          </Form.Item>
          {addRole === AGENT_ROLE ? (
            <div className={`mb-4 ${HINT}`}>The agent sets its own password: you get a link to send it after Create.</div>
          ) : (
            <Form.Item name="password" label="Password" rules={[{ required: true, min: 12, message: "At least 12 characters" }]}>
              <Input.Password />
            </Form.Item>
          )}
          <Form.Item name="role" label="Role">
            <Select options={roleOptionsOf(allowedRoles)} />
          </Form.Item>
          {addRole === AGENT_ROLE ? agentCompanyField : orgUnitFields(null)}
        </Form>
      </Modal>

      <Modal open={!!editTarget} onCancel={() => !saving && setEditTarget(null)} onOk={submitEdit} confirmLoading={saving} title={`Edit ${editTarget?.email ?? ""}`} okText="Save" destroyOnHidden>
        <Form form={editForm} layout="vertical" className="pt-2">
          <Form.Item name="displayName" label="Name">
            <Input />
          </Form.Item>
          <Form.Item name="role" label="Role">
            <Select options={roleOptionsOf(editRoles)} disabled={!!roleRefusal} title={roleRefusal ?? undefined} />
          </Form.Item>
          {asksRoleJobs && (
            <div className="mb-4">
              <NamedOnJobs handles={roleHandles} warning={roleWarning} href={roleHref} />
            </div>
          )}
          {isAgentAccount(editTarget) ? agentCompanyField : orgUnitFields(editTarget)}
          {!isAgentAccount(editTarget) && reportsToField}
          {isAgentAccount(editTarget) ? (
            <div className={HINT}>The agent changes its own password in the portal. If it is forgotten, make a new link with the key button in the list.</div>
          ) : (
            <Form.Item name="password" label="New password (leave blank to keep)" rules={[{ min: 12, message: "At least 12 characters" }]}>
              <Input.Password placeholder="••••••••" />
            </Form.Item>
          )}
        </Form>
      </Modal>

      <WarningConfirm
        open={!!linkTarget}
        onClose={() => !linking && setLinkTarget(null)}
        onConfirm={confirmLink}
        loading={linking}
        title="New password link"
        description={`Make a new link for ${linkTarget?.email}?${linkTarget?.access?.password === "none" ? " A link made before stops working." : " The password it has stops working at once and it is signed out, until it sets a new one through the link."}`}
        confirmLabel="Make the link"
        warnedLabel="Make the link"
        warned={false}
        width={420}
      />
      <PasswordLinkDialog made={linkMade} onClose={() => setLinkMade(null)} />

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
        {asksJobs && <NamedOnJobs handles={handles} warning={handlesWarning} href={handlesHref} />}
      </WarningConfirm>
    </>
  );
}
