"use client";

import { useState } from "react";
import { Button, Modal, Form } from "antd";
import type { RefSelectProps } from "antd";
import { Table } from "@/components/Table";
import { PlusOutlined, EditOutlined, DeleteOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { apiErrorMessage } from "@/lib/api";
import { nearestCountry } from "@/lib/places";
import { useToast } from "@/lib/toast";
import { ConfirmModal } from "@/components/ConfirmModal";
import { COUNTRY_SEARCH } from "@/components/countryOptions";
import { SearchSelect } from "@/components/SearchSelect";
import { LoadFailed } from "@/components/LoadFailed";
import { SectionCard } from "@/components/SectionCard";
import { useActionDialog } from "@/hooks/useActionDialog";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { useCountries } from "@/hooks/useOrgUnits";
import type { Country } from "@/hooks/useOrgUnits";
import { COUNTRIES } from "@/lib/countries";
import { matchesSearch, sectionTitle, emptyText, savedText } from "../_lib/orgSearch";
import { countryValues, fillForm } from "../_lib/openingValues";

// "new" = adding, otherwise the country being edited.
type Editing = Country | "new";

interface CountriesManagerProps {
  search: string;
}

export function CountriesManager({ search }: CountriesManagerProps) {
  const toast = useToast();
  const { countries, isLoading, error, refetch, createCountry, updateCountry, deleteCountry } = useCountries();
  const shown = countries.filter((c) => matchesSearch(search, c.name, c.code));
  const edit = useActionDialog<Editing>();
  const remove = useActionDialog<Country>();
  const [form] = Form.useForm<{ code: string }>();
  const focus = useFocusOnOpen<RefSelectProps>();

  // A country is added once; the one being edited stays choosable.
  const editedId = edit.target && edit.target !== "new" ? edit.target.id : null;
  const taken = new Set(countries.filter((c) => c.id !== editedId).map((c) => c.code));
  const options = COUNTRIES.map((c) => ({ value: c.code, label: taken.has(c.code) ? `${c.name} (already added)` : c.name, disabled: taken.has(c.code) }));
  // antd gives Enter the first country that can be chosen: with "HR" typed and Croatia added, Bahrain. It takes none then.
  const [typed, setTyped] = useState("");
  const nearest = nearestCountry(COUNTRIES.map((c) => c.code), typed);

  const handleOpen = (target: Editing) => {
    fillForm(form, countryValues(target));
    edit.open(target);
  };

  const handleSubmit = () =>
    edit.run(async (target) => {
      // antd marks the invalid fields itself; a failed check just stops here.
      const values = await form.validateFields().catch(() => null);
      if (!values) return false;
      const { code } = values;
      try {
        const { country } = target === "new" ? await createCountry({ code }) : await updateCountry({ id: target.id, input: { code, expected: { code: target.code } } });
        toast.success(savedText("Country", search, country.name, country.code));
        return true;
      } catch (e) {
        // e.g. already added, or branches are still in the country being changed
        toast.error(`Could not save the country: ${apiErrorMessage(e)}`);
        return false;
      }
    });

  const handleDelete = () =>
    remove.run(async (target) => {
      try {
        await deleteCountry(target.id);
        toast.success("Country removed");
      } catch (e) {
        // e.g. branches are still in this country
        toast.error(`Could not remove the country: ${apiErrorMessage(e)}`);
      }
      return true;
    });

  const columns: ColumnsType<Country> = [
    { title: "Name", dataIndex: "name" },
    { title: "Code", dataIndex: "code", width: 200 },
    {
      title: "",
      key: "actions",
      width: 90,
      render: (_: unknown, r) => (
        <div className="flex justify-end gap-1">
          <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${r.name}`} onClick={() => handleOpen(r)} />
          <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Remove ${r.name}`} onClick={() => remove.open(r)} />
        </div>
      ),
    },
  ];

  return (
    <>
      <SectionCard
        title={sectionTitle("Countries", shown.length, countries.length, !isLoading && !error)}
        bodyClassName="p-2"
        extra={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => handleOpen("new")}>
            Add Country
          </Button>
        }
      >
        <Table<Country>
          size="small"
          rowKey="id"
          loading={isLoading}
          // antd keeps an empty table silent while it loads only when it is given no rows at all.
          dataSource={isLoading ? undefined : shown}
          columns={columns}
          pagination={false}
          locale={{
            emptyText: error ? (
              <LoadFailed what="the countries" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
            ) : (
              emptyText(search, "No countries yet")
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
        title={edit.target === "new" ? "Add Country" : "Edit Country"}
        okText="Save"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" className="pt-2">
          <Form.Item name="code" label="Country" rules={[{ required: true, message: "Choose a country" }]}>
            <SearchSelect
              ref={focus.ref}
              {...COUNTRY_SEARCH}
              onSearch={setTyped}
              defaultActiveFirstOption={!nearest || !taken.has(nearest)}
              placeholder="Choose a country"
              options={options}
            />
          </Form.Item>
        </Form>
      </Modal>

      <ConfirmModal
        open={!!remove.target}
        onClose={remove.close}
        onConfirm={() => void handleDelete()}
        loading={remove.busy}
        cancelDisabled={remove.busy}
        title="Remove country"
        description={`Remove ${remove.target?.name} from the organization?`}
        confirmLabel="Remove"
        danger
      />
    </>
  );
}
