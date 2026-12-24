"use client";

import { Button, Modal, Form, Input } from "antd";
import type { InputRef } from "antd";
import { Table } from "@/components/Table";
import { PlusOutlined, EditOutlined, DeleteOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { ConfirmModal } from "@/components/ConfirmModal";
import { LoadFailed } from "@/components/LoadFailed";
import { SectionCard } from "@/components/SectionCard";
import { useActionDialog } from "@/hooks/useActionDialog";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useDepartments } from "@/hooks/useOrgUnits";
import type { Department } from "@/hooks/useOrgUnits";
import { matchesSearch, sectionTitle, emptyText, savedText } from "../_lib/orgSearch";
import { departmentValues, fillForm } from "../_lib/openingValues";
import { rightsChange } from "../_lib/departmentRights";
import { ORG_NAME_MAX } from "../_lib/orgNames";

// "new" = adding, otherwise the department being renamed.
type Editing = Department | "new";

interface DepartmentsManagerProps {
  search: string;
}

export function DepartmentsManager({ search }: DepartmentsManagerProps) {
  const toast = useToast();
  const { departments, isLoading, error, refetch, createDepartment, updateDepartment, deleteDepartment } = useDepartments();
  const shown = departments.filter((d) => matchesSearch(search, d.name));
  const edit = useActionDialog<Editing>();
  const remove = useActionDialog<Department>();
  const [form] = Form.useForm<{ name: string }>();
  const focus = useFocusOnOpen<InputRef>();
  const typedName = Form.useWatch("name", form);
  const renamed = edit.target && edit.target !== "new" ? edit.target : null;
  const rights = renamed && typedName?.trim() ? rightsChange(renamed.name, typedName) : "";

  const handleOpen = (target: Editing) => {
    fillForm(form, departmentValues(target));
    edit.open(target);
  };

  const handleSubmit = () =>
    edit.run(async (target) => {
      // antd marks the invalid fields itself; a failed check just stops here.
      const values = await form.validateFields().catch(() => null);
      if (!values) return false;
      const { name } = values;
      try {
        const { department } = target === "new" ? await createDepartment(name) : await updateDepartment({ id: target.id, name, expected: { name: target.name } });
        toast.success(savedText("Department", search, department.name));
        return true;
      } catch (e) {
        toast.error(`Could not save the department: ${apiErrorMessage(e)}`);
        return false;
      }
    });

  const handleDelete = () =>
    remove.run(async (target) => {
      try {
        await deleteDepartment(target.id);
        toast.success("Department removed");
      } catch (e) {
        toast.error(`Could not remove the department: ${apiErrorMessage(e)}`);
      }
      return true;
    });

  const columns: ColumnsType<Department> = [
    { title: "Name", dataIndex: "name", className: "[overflow-wrap:anywhere]" },
    {
      title: "",
      key: "actions",
      width: 90,
      render: (_: unknown, r) => (
        <div className="flex justify-end gap-1">
          <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Rename ${r.name}`} onClick={() => handleOpen(r)} />
          <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Remove ${r.name}`} onClick={() => remove.open(r)} />
        </div>
      ),
    },
  ];

  return (
    <>
      <SectionCard
        title={sectionTitle("Departments", shown.length, departments.length, !isLoading && !error)}
        bodyClassName="p-2"
        extra={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => handleOpen("new")}>
            Add Department
          </Button>
        }
      >
        <Table<Department>
          size="small"
          rowKey="id"
          loading={isLoading}
          // antd keeps an empty table silent while it loads only when it is given no rows at all.
          dataSource={isLoading ? undefined : shown}
          columns={columns}
          pagination={false}
          locale={{
            emptyText: error ? (
              <LoadFailed what="the departments" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
            ) : (
              emptyText(search, "No departments yet")
            ),
          }}
        />
      </SectionCard>

      <Modal
        open={!!edit.target}
        onCancel={edit.close}
        onOk={() => void handleSubmit()}
        confirmLoading={edit.busy}
        cancelButtonProps={{ disabled: edit.busy }}
        closable={!edit.busy}
        afterOpenChange={focus.afterOpenChange}
        title={edit.target === "new" ? "Add Department" : "Rename Department"}
        okText="Save"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" className="pt-2">
          <Form.Item name="name" label="Name" extra={rights && <span className="text-amber-700">{rights}</span>} rules={[{ required: true, whitespace: true, message: "Name is required" }]}>
            <Input ref={focus.ref} placeholder="e.g. Sea Import" maxLength={ORG_NAME_MAX} onPressEnter={() => void handleSubmit()} />
          </Form.Item>
        </Form>
      </Modal>

      <ConfirmModal
        open={!!remove.target}
        onClose={remove.close}
        onConfirm={() => void handleDelete()}
        loading={remove.busy}
        cancelDisabled={remove.busy}
        title="Remove department"
        description={[
          `Remove ${remove.target?.name}? Its users become unassigned and stop seeing its noticeboard posts. A department added later under the same name does not bring those posts back.`,
          remove.target && rightsChange(remove.target.name, null),
        ]
          .filter(Boolean)
          .join(" ")}
        confirmLabel="Remove"
        danger
      />
    </>
  );
}
