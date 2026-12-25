"use client";

import { useMemo, useState } from "react";
import { Button, Modal, Form, Input } from "antd";
import type { InputRef } from "antd";
import { Table } from "@/components/Table";
import { PlusOutlined, EditOutlined, DeleteOutlined } from "@ant-design/icons";
import type { ColumnsType } from "antd/es/table";
import { apiErrorMessage } from "@/lib/api";
import { useToast } from "@/lib/toast";
import { ConfirmModal } from "@/components/ConfirmModal";
import { COUNTRY_SEARCH } from "@/components/countryOptions";
import { SearchSelect } from "@/components/SearchSelect";
import { LoadFailed } from "@/components/LoadFailed";
import { SectionCard } from "@/components/SectionCard";
import { useActionDialog } from "@/hooks/useActionDialog";
import { useBranchMoveNotices } from "@/hooks/useBranchMoveNotices";
import { useFocusOnOpen } from "@/hooks/useFocusOnOpen";
import { EMPTY } from "@/styles/ui";
import { useBranches, useCountries, useLocations } from "@/hooks/useOrgUnits";
import type { Branch, BranchInput } from "@/hooks/useOrgUnits";
import { matchesSearch, sectionTitle, emptyText, savedText } from "../_lib/orgSearch";
import { branchValues, fillForm } from "../_lib/openingValues";
import { cityMatches, cityOption, cityRank, savedCityOption, type CityOption } from "../_lib/citySearch";
import { ORG_NAME_MAX } from "../_lib/orgNames";
import { branchMoveText } from "../_lib/branchMove";

// "new" = adding, otherwise the branch being edited.
type Editing = Branch | "new";

interface BranchesManagerProps {
  search: string;
}

export function BranchesManager({ search }: BranchesManagerProps) {
  const toast = useToast();
  const { branches, isLoading, error, refetch, createBranch, updateBranch, deleteBranch } = useBranches();
  const shown = branches.filter((b) => matchesSearch(search, b.name, b.city, b.country, b.countryCode));
  const edit = useActionDialog<Editing>();
  const remove = useActionDialog<Branch>();
  const readMoveNotices = useBranchMoveNotices();
  // The question asked before a branch moves to another country, while it is open.
  const [moveText, setMoveText] = useState<string | null>(null);
  const [form] = Form.useForm<BranchInput>();
  const focus = useFocusOnOpen<InputRef>();
  const { countries, isLoading: countriesLoading, error: countriesError, refetch: refetchCountries } = useCountries();
  const edited = edit.target && edit.target !== "new" ? edit.target : null;
  // The branch's own country keeps its name in the field when the list could not be read, or is not read yet.
  const countryOptions = countries.map((c) => ({ value: c.code, label: c.name }));
  if (edited?.countryCode && !countries.some((c) => c.code === edited.countryCode)) {
    countryOptions.push({ value: edited.countryCode, label: edited.country });
  }
  // The city list follows the country chosen in the dialog.
  const countryCode = Form.useWatch("countryCode", form);
  const { locations, isLoading: locationsLoading, error: locationsError, refetch: refetchLocations } = useLocations(edit.target ? countryCode : undefined);
  const cities = useMemo(() => locations.map(cityOption), [locations]);
  // So does its city.
  const savedCity = edited?.locationId && edited.city && edited.countryCode === countryCode && !cities.length ? [savedCityOption(edited.locationId, edited.city)] : null;
  const noCities = !!countryCode && !locationsLoading && !locationsError && !locations.length;

  // A city belongs to one country: choosing another country clears it.
  const handleValuesChange = (changed: Partial<BranchInput>) => {
    if ("countryCode" in changed) form.setFieldValue("locationId", undefined);
  };

  const handleOpen = (target: Editing) => {
    fillForm(form, branchValues(target));
    edit.open(target);
  };

  const handleSubmit = (moveConfirmed = false) =>
    edit.run(async (target) => {
      // antd marks the invalid fields itself; a failed check just stops here.
      const input = await form.validateFields().catch(() => null);
      if (!input) return false;
      if (target !== "new" && target.countryCode && input.countryCode !== target.countryCode && !moveConfirmed) {
        const notices = await readMoveNotices(target.id, input.countryCode);
        if (notices !== 0) {
          const to = countryOptions.find((c) => c.value === input.countryCode)?.label ?? input.countryCode;
          setMoveText(branchMoveText(target.name, target.country, to, notices));
          return false;
        }
      }
      try {
        const { branch } =
          target === "new"
            ? await createBranch(input)
            : await updateBranch({ id: target.id, input: { ...input, expected: { name: target.name, countryCode: target.countryCode, locationId: target.locationId } } });
        toast.success(savedText("Branch", search, branch.name, branch.city, branch.country, branch.countryCode));
        return true;
      } catch (e) {
        toast.error(`Could not save the branch: ${apiErrorMessage(e)}`);
        return false;
      }
    });

  const handleDelete = () =>
    remove.run(async (target) => {
      try {
        await deleteBranch(target.id);
        toast.success("Branch removed");
      } catch (e) {
        toast.error(`Could not remove the branch: ${apiErrorMessage(e)}`);
      }
      return true;
    });

  const columns: ColumnsType<Branch> = [
    { title: "Name", dataIndex: "name", render: (name: string) => <div className="max-w-80 [overflow-wrap:anywhere]">{name}</div> },
    { title: "City", dataIndex: "city", width: 200, render: (city: string | null) => city ?? <span className={EMPTY}>—</span> },
    { title: "Country", dataIndex: "country", width: 200 },
    {
      title: "",
      key: "actions",
      width: 90,
      fixed: "right",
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
        title={sectionTitle("Branches", shown.length, branches.length, !isLoading && !error)}
        bodyClassName="p-2"
        extra={
          <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => handleOpen("new")}>
            Add Branch
          </Button>
        }
      >
        <Table<Branch>
          size="small"
          rowKey="id"
          loading={isLoading}
          // antd keeps an empty table silent while it loads only when it is given no rows at all.
          dataSource={isLoading ? undefined : shown}
          columns={columns}
          pagination={false}
          // On a phone it scrolls sideways in its card, instead of widening the page.
          scroll={{ x: "max-content" }}
          locale={{
            emptyText: error ? (
              <LoadFailed what="the branches" error={apiErrorMessage(error)} onRetry={() => void refetch()} />
            ) : (
              emptyText(search, "No branches yet")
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
        title={edit.target === "new" ? "Add Branch" : "Edit Branch"}
        okText="Save"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" className="pt-2" onValuesChange={handleValuesChange}>
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: "Name is required" }]}>
            <Input ref={focus.ref} placeholder="e.g. Prague Office" maxLength={ORG_NAME_MAX} onPressEnter={() => void handleSubmit()} />
          </Form.Item>
          <Form.Item
            name="countryCode"
            label="Country"
            extra={
              countriesError ? (
                <LoadFailed what="the countries" error={apiErrorMessage(countriesError)} onRetry={() => void refetchCountries()} />
              ) : countriesLoading || countries.length ? (
                "Users of this branch see the noticeboard of this country."
              ) : (
                "Add the country under Countries below first."
              )
            }
            rules={[{ required: true, message: "Choose a country" }]}
          >
            <SearchSelect {...COUNTRY_SEARCH} loading={countriesLoading} placeholder="Choose a country" options={countryOptions} />
          </Form.Item>
          <Form.Item
            name="locationId"
            label="City"
            extra={
              locationsError ? (
                <LoadFailed what="the cities" error={apiErrorMessage(locationsError)} onRetry={() => void refetchLocations()} />
              ) : noCities ? (
                "The app's list of places has no city in this country, so a branch can't be added in it."
              ) : undefined
            }
            rules={[{ required: true, message: "Choose a city" }]}
          >
            <SearchSelect<number, CityOption>
              disabled={!countryCode}
              loading={locationsLoading}
              placeholder={countryCode ? "Type to search the cities of this country" : "Choose a country first"}
              options={savedCity ?? cities}
              filterOption={(input, option) => !!option && cityMatches(option as CityOption, input)}
              filterSort={(a, b, { searchValue }) => cityRank(a, searchValue) - cityRank(b, searchValue)}
              // A long label goes on over the next line: its end, the code, tells places of the same name apart.
              optionRender={(option) => <span className="whitespace-normal [overflow-wrap:anywhere]">{option.label}</span>}
              notFoundContent={locationsLoading ? "Loading cities…" : locationsError ? "The cities could not be loaded" : "No city found"}
            />
          </Form.Item>
        </Form>
      </Modal>

      <ConfirmModal
        open={!!moveText}
        onClose={() => setMoveText(null)}
        onConfirm={() => {
          setMoveText(null);
          void handleSubmit(true);
        }}
        title="Move branch to another country"
        description={moveText ?? ""}
        confirmLabel="Move"
      />

      <ConfirmModal
        open={!!remove.target}
        onClose={remove.close}
        onConfirm={() => void handleDelete()}
        loading={remove.busy}
        cancelDisabled={remove.busy}
        title="Remove branch"
        description={`Remove ${remove.target?.name}? Its users become unassigned and stop seeing its notices and those for its country. A branch added later under the same name does not bring its notices back.`}
        confirmLabel="Remove"
        danger
      />
    </>
  );
}
