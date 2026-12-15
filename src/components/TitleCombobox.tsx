"use client";
// The job title box with suggestions (DECISIONS.md, "Search form lists").
// It stays a normal text box: whatever is typed is what gets searched. The
// list only helps people pick, following the WAI-ARIA combobox pattern with
// list autocomplete and no automatic selection:
// - clicking or tapping the box shows the list (all titles when it is empty);
// - typing filters it, and nothing is highlighted, so Enter searches exactly
//   what was typed;
// - the arrow keys move through the list, and only then does Enter pick the
//   highlighted title (into the box, without searching);
// - Escape and Tab close the list, and the text stays as typed.
// Without JavaScript, or when the list did not load, it is a plain text box.

import { type KeyboardEvent, useEffect, useState } from "react";
import { matchTitles } from "@/lib/search";

export function TitleCombobox({
  id,
  name,
  value,
  titles,
  onChange,
  describedBy,
}: {
  id: string;
  name: string;
  value: string;
  titles: string[];
  onChange: (value: string) => void;
  describedBy?: string;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = `${id}-list`;
  const options = matchTitles(titles, value);
  const shown = open && options.length > 0;
  const activeId = shown && active >= 0 ? `${id}-option-${active}` : undefined;

  // Keep the highlighted title in view when the list scrolls.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function show(at = -1) {
    setOpen(true);
    setActive(at);
  }

  function close() {
    setOpen(false);
    setActive(-1);
  }

  function pick(title: string) {
    onChange(title);
    close();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (!shown) show(0);
        else setActive((i) => Math.min(i + 1, options.length - 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        if (!shown) show(options.length - 1);
        else setActive((i) => Math.max(i - 1, -1)); // above the first title is the box itself
        break;
      case "Enter":
        if (shown && active >= 0 && options[active] !== undefined) {
          e.preventDefault(); // pick, do not search
          pick(options[active]);
        } else {
          close(); // the form searches exactly what was typed
        }
        break;
      case "Escape":
        if (shown) {
          e.preventDefault(); // close the list; keep the text
          close();
        }
        break;
      case "Tab":
        close();
        break;
    }
  }

  return (
    <div className="combobox">
      <input
        id={id}
        name={name}
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-describedby={describedBy}
        value={value}
        maxLength={100}
        autoComplete="off"
        placeholder="Any job title"
        onChange={(e) => {
          onChange(e.target.value);
          show();
        }}
        onClick={() => show()}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      <ul id={listId} role="listbox" aria-label="Job title suggestions" className="combo-list" hidden={!shown}>
        {shown &&
          options.map((title, i) => (
            <li
              key={title}
              id={`${id}-option-${i}`}
              role="option"
              aria-selected={i === active}
              className="combo-option"
              // Keep focus in the box, so the list does not close before the click.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(title)}
            >
              {title}
            </li>
          ))}
      </ul>
    </div>
  );
}
