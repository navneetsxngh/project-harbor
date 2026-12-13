"use client";
// Shown if the search page itself fails to load (for example the database is
// down). Search results have their own error notice on the page.

import { RotateCcw } from "lucide-react";
import { Notice } from "@/components/ui";

export default function SearchError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="main">
      <Notice tone="error" title="Search did not load" role="alert" data-testid="search-page-error">
        <p>The app could not reach the database. Check that the local stack is running (`npm run up`), then try again.</p>
        <p>
          <button type="button" className="button secondary small" onClick={reset}>
            <RotateCcw aria-hidden size={16} />
            Try again
          </button>
        </p>
      </Notice>
    </main>
  );
}
