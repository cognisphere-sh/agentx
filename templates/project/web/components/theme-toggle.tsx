"use client";
// The light and dark switch. The theme follows the system until the person picks one, which this browser keeps in the cookie
// theme: the server reads it (lib/theme.ts) and puts it on <html data-theme>; without it, app/theme.css follows the system.
import { useSyncExternalStore } from "react";
import { Icon, icons } from "./icon.tsx";

function system(): MediaQueryList {
	return matchMedia("(prefers-color-scheme: dark)");
}

/** The theme the page shows: the one picked, else the system's. */
export function shownTheme(): "light" | "dark" {
	const picked = document.documentElement.dataset.theme;
	if (picked === "light" || picked === "dark") return picked;
	return system().matches ? "dark" : "light";
}

/** Calls onChange when the theme shown changes, picked or the system's; answers what stops it. */
export function subscribeTheme(onChange: () => void): () => void {
	const observer = new MutationObserver(onChange);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	const media = system();
	media.addEventListener("change", onChange);
	return () => {
		observer.disconnect();
		media.removeEventListener("change", onChange);
	};
}

/** A button that switches to the other theme. */
export function ThemeToggle() {
	// Null on the server, which cannot know the system's.
	const theme = useSyncExternalStore(subscribeTheme, shownTheme, () => null);
	const dark = theme === "dark";
	const label = dark ? "Switch to light theme" : "Switch to dark theme";

	function flip() {
		const next = dark ? "light" : "dark";
		document.documentElement.dataset.theme = next;
		// A year; a browser that blocks cookies still changes the theme for this page.
		document.cookie = `theme=${next}; path=/; max-age=31536000; samesite=lax`;
	}

	return (
		<button type="button" className="icon-button" onClick={flip} aria-label={label} title={label} disabled={theme === null}>
			<Icon d={dark ? icons.sun : icons.moon} />
		</button>
	);
}
