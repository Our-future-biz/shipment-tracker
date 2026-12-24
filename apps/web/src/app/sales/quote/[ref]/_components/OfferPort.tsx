import { usePlaceSearch } from "@/hooks/usePlaceSearch";

// A port of an ocean offer with its code. A tariff that writes ports by a short code gives no name
// for one the quote doesn't have either: the place list does, and the code stands once until then.
export const OfferPort = ({ name, code }: { name: string; code: string }) => {
  const unnamed = name === code;
  const { data } = usePlaceSearch(code, unnamed && !!code);
  const shown = unnamed ? data?.places.find((p) => p.code === code)?.name : name;
  return (
    <>
      {shown} <span className={shown ? "text-slate-400" : undefined}>{code}</span>
    </>
  );
};
