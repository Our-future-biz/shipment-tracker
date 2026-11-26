"use client";

import { Suspense } from "react";
import { FloorStockCount } from "../_components/FloorStockCount";

// Floor mode: the stock count of a zone (Owl Council 2, W13).
export default function FloorStockCountPage() {
  return (
    <Suspense fallback={null}>
      <FloorStockCount />
    </Suspense>
  );
}
