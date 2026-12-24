"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { controllers, interfaces } from "@/lib/api/client";
import { useSupplierTariffCache, useSupplierTariffOffers, type SeenVersion, type VersionDatesChange } from "./useSupplierTariffs";

// First / last mile hauliers' tariffs (Tariffs → Last / First Mile Collections): the hauliers, their
// tariffs and versions, one version's layout, findings and tables, our hubs, a manager's actions on
// a draft, and the offers Sales asks for on an LCL or air quote.

export type CollectionHaulierItem = interfaces.CollectionHaulierItem;
export type CollectionTariffItem = interfaces.CollectionTariffItem;
export type CollectionTariffVersionDetail = interfaces.CollectionTariffVersionDetail;
export type CollectionLayout = interfaces.CollectionLayout;
export type CollectionHub = interfaces.CollectionHub;
export type CollectionFreightMode = interfaces.CollectionFreightMode;
export type CollectionTry = interfaces.CollectionTry;
export type CollectionOffer = interfaces.CollectionOffer;
export type CollectionUpload = controllers.CollectionUploadRequest;
export type CollectionOffersRequest = controllers.CollectionOffersRequest;
/** A version tried between two postcodes, with the version's id */
export type CollectionTryRequest = controllers.CollectionTryRequest & { id: string };
/** A tariff's name and freight, with the tariff's id */
export type CollectionTariffUpdate = controllers.CollectionTariffUpdateRequest & { id: string };

export const collectionTariffKeys = {
  all: ["collection-tariffs"] as const,
  hauliers: () => [...collectionTariffKeys.all, "hauliers"] as const,
  haulier: (customerId: string) => [...collectionTariffKeys.all, "haulier", customerId] as const,
  version: (id: string) => [...collectionTariffKeys.all, "version", id] as const,
  hubs: () => [...collectionTariffKeys.all, "hubs"] as const,
  offers: (req: CollectionOffersRequest | null) => [...collectionTariffKeys.all, "offers", req] as const,
};

export const useCollectionHauliers = () => {
  const query = useQuery({ queryKey: collectionTariffKeys.hauliers(), queryFn: () => api.tariffs.collectionHaulierList() });
  return { hauliers: query.data?.hauliers ?? [], isLoading: query.isLoading, error: query.error };
};

export const useCollectionHaulier = (customerId: string) => {
  const query = useQuery({ queryKey: collectionTariffKeys.haulier(customerId), queryFn: () => api.tariffs.collectionHaulierGet(customerId), enabled: !!customerId });
  return { detail: query.data ?? null, isLoading: query.isLoading, error: query.error };
};

export const useCollectionTariffVersion = (id: string) => {
  const query = useQuery({ queryKey: collectionTariffKeys.version(id), queryFn: () => api.tariffs.collectionVersionGet(id).then((r) => r.version), enabled: !!id });
  return { version: query.data ?? null, isLoading: query.isLoading, error: query.error };
};

/** Our hubs, one per freight mode that has one. With `enabled: false` nothing is asked (a quote that has no collection to price). */
export const useCollectionHubs = ({ enabled = true } = {}) => {
  const query = useQuery({ queryKey: collectionTariffKeys.hubs(), queryFn: () => api.tariffs.collectionHubList().then((r) => r.hubs), enabled });
  return { hubs: query.data ?? [], isLoading: query.isLoading, error: query.error, refetch: query.refetch };
};

// Every haulier's price for a consignment (Sales → Pricing): nothing is asked while `req` is null.
export const useCollectionOffers = (req: CollectionOffersRequest | null) =>
  useSupplierTariffOffers(collectionTariffKeys.offers(req), api.tariffs.collectionOffers, req);

/** The file a version was read from. */
export const fetchCollectionTariffSource = (id: string) => api.tariffs.collectionVersionSource(id).then((r) => r.file);

// The manager's actions. Each one refreshes every collections query (useSupplierTariffCache).
export const useCollectionTariffActions = () => {
  const { refresh, keep, refused, shownAt, discarded } = useSupplierTariffCache<CollectionTariffVersionDetail>(collectionTariffKeys.all, collectionTariffKeys.version);

  const upload = useMutation({ mutationFn: (req: CollectionUpload) => api.tariffs.collectionUpload(req).then((r) => keep(r.version)) });
  const relayout = useMutation({
    mutationFn: ({ id, layout }: { id: string; layout: CollectionLayout }) => api.tariffs.collectionVersionLayout(id, { layout, seenAt: shownAt(id) }).then((r) => keep(r.version)),
    onError: refused,
  });
  const approve = useMutation({ mutationFn: ({ id, seenAt }: SeenVersion) => api.tariffs.collectionVersionApprove(id, { seenAt }).then((r) => keep(r.version)), onError: refused });
  const setDates = useMutation({ mutationFn: ({ id, ...dates }: VersionDatesChange) => api.tariffs.collectionVersionDates(id, dates).then((r) => keep(r.version)), onError: refused });
  const discard = useMutation({ mutationFn: ({ id, seenAt }: SeenVersion) => api.tariffs.collectionVersionDiscard(id, { seenAt }), onSuccess: discarded, onError: refused });
  const update = useMutation({ mutationFn: ({ id, ...fields }: CollectionTariffUpdate) => api.tariffs.collectionTariffUpdate(id, fields), onSuccess: refresh, onError: refused });
  const setHub = useMutation({ mutationFn: (hub: CollectionHub) => api.tariffs.collectionHubSet(hub), onSuccess: refresh, onError: refused });
  const tryRoute = useMutation({ mutationFn: ({ id, ...route }: CollectionTryRequest) => api.tariffs.collectionVersionTry(id, route) });

  return {
    upload: upload.mutateAsync,
    isUploading: upload.isPending,
    relayout: relayout.mutateAsync,
    isRelayouting: relayout.isPending,
    approve: approve.mutateAsync,
    isApproving: approve.isPending,
    setDates: setDates.mutateAsync,
    isSettingDates: setDates.isPending,
    discard: discard.mutateAsync,
    isDiscarding: discard.isPending,
    update: update.mutateAsync,
    isUpdating: update.isPending,
    setHub: setHub.mutateAsync,
    isSettingHub: setHub.isPending,
    tryRoute: tryRoute.mutateAsync,
    isTrying: tryRoute.isPending,
  };
};
