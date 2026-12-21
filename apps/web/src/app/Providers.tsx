"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThemeProvider } from "@/lib/theme/ThemeProvider";
import { AuthProvider } from "@/lib/auth/AuthContext";
import { refetchOnReturn } from "@/lib/windowFocus";
import { useState } from "react";

refetchOnReturn();

interface ProvidersProps {
  children: React.ReactNode;
}

export const Providers = ({ children }: ProvidersProps) => {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        // Data zustanou pouzitelna 1 minutu - prepnuti zalozky nebo navrat
        // na stranku pak zobrazi ulozena data okamzite a pripadnou aktualizaci
        // dohraje na pozadi, misto aby ukazoval prazdne "Loading...".
        staleTime: 60 * 1000,
        gcTime: 10 * 60 * 1000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
      // A save made with the network off is tried at once and fails with its error, instead of waiting
      // unseen until the network is back: nothing looks saved (a PIN "Locked", a sent message) that is
      // not, and a second click does not queue a copy (SHP-0944, SHP-1299).
      mutations: {
        networkMode: "always",
      },
    },
  }));

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ThemeProvider>{children}</ThemeProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
};
