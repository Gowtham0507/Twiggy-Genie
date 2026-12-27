"use client";

import React from "react";

/**
 * Renders simple bold (**text**) and bullet lists as React elements.
 * NEVER uses dangerouslySetInnerHTML so model/dataset text cannot inject HTML/JS.
 */
export function SafeText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div>
      {lines.map((line, i) => {
        const trimmed = line.trim();
        const isBullet = trimmed.startsWith("* ") || trimmed.startsWith("- ");
        const content = isBullet ? trimmed.slice(2) : line;
        const parts = content.split(/(\*\*[^*]+\*\*)/g);
        const rendered = parts.map((p, j) => {
          if (p.startsWith("**") && p.endsWith("**") && p.length > 4) {
            return <strong key={j}>{p.slice(2, -2)}</strong>;
          }
          return <React.Fragment key={j}>{p}</React.Fragment>;
        });

        if (isBullet) {
          return (
            <div key={i} style={{ display: "flex", gap: 8, paddingLeft: 4, marginTop: 2 }}>
              <span aria-hidden="true">•</span>
              <span>{rendered}</span>
            </div>
          );
        }
        return (
          <div key={i} style={{ minHeight: line === "" ? 8 : undefined }}>
            {rendered}
          </div>
        );
      })}
    </div>
  );
}
