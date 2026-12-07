// The page around every page: the theme picked, in the server's HTML, and the brand in the browser's tab.
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { brand } from "../app.config.ts";
import { pickedTheme } from "../lib/theme.ts";
import "./theme.css";
import "./base.css";
import "./globals.css";

/** The tab's title: the page's, then the brand's. */
export const metadata: Metadata = { title: { default: brand.name, template: `%s · ${brand.name}` } };

// A page that notFound() or forbidden() answers in render is Next's bare error document until its JavaScript runs: no layout and
// no CSS. Its color-scheme, the theme picked or the system's, paints that blank page in the right theme.
/** viewport-fit=cover lets the pages pad for a phone's notch and home bar with env(safe-area-inset-*); and the color-scheme. */
export async function generateViewport(): Promise<Viewport> {
	return { width: "device-width", initialScale: 1, viewportFit: "cover", colorScheme: (await pickedTheme()) ?? "light dark" };
}

/** The html and body of every page, with data-theme when the person picked one. */
export default async function RootLayout({ children }: { children: ReactNode }) {
	return (
		<html lang="en" data-theme={await pickedTheme()}>
			<body>{children}</body>
		</html>
	);
}
