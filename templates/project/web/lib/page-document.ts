// The document an agent's page shows in its frame: its template filled with the title, the agent's HTML, the theme and the
// bridge, under a Content-Security-Policy that keeps the page's scripts from reaching the network.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bucketPublicUrl } from "./coordinator.ts";
import { type Page, pageHtml } from "./pages.ts";

const root = /* turbopackIgnore: true */ process.cwd();

// The folder of the page templates, web/page-templates/, which agentx's pages service lists for the agents too.
const templatesDir = join(root, "page-templates");

/** The name of a webhook a page calls, as the bridge and /api/pages/<id>/webhook check it. */
export const callName = /^[a-zA-Z0-9-]{1,100}$/;

// A template's name, as the pages service checks it: it is joined into a path.
const templateName = /^[a-zA-Z0-9-]+$/;

// Runs in the frame. It sizes the frame to the page, takes the shell's light or dark, and gives the page agentx.webhook, which
// posts the call to the shell and waits for its answer: data as JSON, or a <form> or FormData as its fields and files, which a
// File crosses postMessage as. A call made before the shell listens, as while it loads, waits for the
// shell's first message, which comes once it does. Messages from any window but the shell are ignored. A link or a form's post would
// leave the page, which the shell's frame-src forbids, so neither does: only a link to a place on the page is followed.
const bridge = `(() => {
	const root = document.documentElement, shell = parent, calls = new Map(), waiting = [];
	let last = 0, heard = false;
	const size = () => shell.postMessage({ agentx: "height", height: Math.ceil(root.getBoundingClientRect().height) }, "*");
	addEventListener("message", (event) => {
		const message = event.data;
		if (event.source !== shell || !message) return;
		if (!heard) {
			heard = true;
			for (const call of waiting.splice(0)) shell.postMessage(call, "*");
		}
		if (message.agentx === "theme" && (message.theme === "light" || message.theme === "dark")) {
			root.dataset.theme = message.theme;
			size();
		}
		if (message.agentx === "answer" && calls.has(message.id)) {
			const call = calls.get(message.id);
			calls.delete(message.id);
			if (message.ok) call.resolve(message.status === undefined ? { ok: true, event: message.event } : { ok: true, event: message.event, status: message.status, answer: message.answer });
			else call.reject(new Error(message.error));
		}
	});
	const webhook = (name, data) => new Promise((resolve, reject) => {
		if (typeof name !== "string" || !${callName}.test(name)) return reject(new Error("A webhook's name is letters, digits and dashes."));
		const id = ++last;
		let call;
		if (data instanceof HTMLFormElement || data instanceof FormData) {
			call = { agentx: "webhook", id, name, form: [...(data instanceof FormData ? data : new FormData(data))] };
		} else {
			let json;
			try {
				json = JSON.stringify(data === undefined ? null : data);
			} catch (error) {
				return reject(new Error("The data is not JSON: " + error.message));
			}
			call = { agentx: "webhook", id, name, data: JSON.parse(json) };
		}
		calls.set(id, { resolve, reject });
		if (heard) shell.postMessage(call, "*");
		else waiting.push(call);
	});
	window.agentx = Object.freeze({ webhook });
	new ResizeObserver(size).observe(root);
	shell.postMessage({ agentx: "ready" }, "*");
	// A form never posts to a URL: form-action and the shell's frame-src forbid it, and the frame would show an error instead of the
	// page. In the capture phase, so a page's handler that stops the event cannot skip it; the page's handlers still get it.
	addEventListener("submit", (event) => event.preventDefault(), true);
	document.addEventListener("click", (event) => {
		const link = event.target instanceof Element && event.target.closest("a[href]");
		if (!link) return;
		event.preventDefault();
		const href = link.getAttribute("href");
		if (href.startsWith("#")) document.getElementById(decodeURIComponent(href.slice(1)))?.scrollIntoView({ behavior: "smooth" });
	});
})();`;

function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// The bucket's public files are the only images and media from elsewhere: under its address only, never all of https:, so an
// image's URL cannot carry what a person types to another server. Its path is kept, as buckets on one S3 host share an origin.
function bucketSource(): string {
	const address = bucketPublicUrl();
	if (!address) return "";
	try {
		const url = new URL(address);
		if (url.protocol !== "https:" && url.protocol !== "http:") return "";
		// ; and , end a directive or a source; URL keeps them in a path.
		const path = url.pathname.replace(/\/?$/, "/").replace(/;/g, "%3B").replace(/,/g, "%2C");
		return ` ${url.origin}${path}`;
	} catch {
		return "";
	}
}

function policy(): string {
	const bucket = bucketSource();
	return [
		"default-src 'none'",
		"script-src 'unsafe-inline'",
		"style-src 'unsafe-inline'",
		`img-src data:${bucket}`,
		`media-src data:${bucket}`,
		"font-src data:",
		"connect-src 'none'",
		"form-action 'none'",
		"base-uri 'none'",
	].join("; ");
}

// Read at each request, so a changed page or template shows at once.
/** The whole HTML document of a page, for its frame's srcdoc, in the theme picked, else the system's. */
export async function pageDocument(page: Page, theme: "light" | "dark" | undefined): Promise<string> {
	if (!templateName.test(page.template)) throw new Error(`The page ${page.id} names the template "${page.template}", which is not a template's name.`);
	// The template's first comment is for the agents (pages service), not the viewer.
	let template = readFileSync(join(templatesDir, `${page.template}.html`), "utf8").replace(/^(\s*<!doctype[^>]*>)?\s*<!--[\s\S]*?-->/i, "$1");
	// On <html>, as the app's own pages have it, so the first frame is painted in it; without, app/theme.css follows the system.
	if (theme) template = template.replace(/<html\b/i, `<html data-theme="${theme}"`);
	const css = ["theme.css", "base.css"].map((file) => readFileSync(join(root, "app", file), "utf8")).join("") + readFileSync(join(templatesDir, "kit.css"), "utf8");
	const parts: Record<string, string> = {
		title: escapeHtml(page.title),
		body: await pageHtml(page.id),
		theme: `<style>${css}</style>`,
		bridge: `<script>${bridge}</script>`,
	};
	// One pass, with a function: the agent's HTML is never read for placeholders, and a $ in it is kept as it is.
	const filled = template.replace(/\{\{(title|body|theme|bridge)\}\}/g, (_, key: string) => parts[key]);
	// First in the head, so the policy covers everything after it.
	const head = /<head(\s[^>]*)?>/i.exec(filled);
	if (!head) throw new Error(`page-templates/${page.template}.html has no <head>, where a page's security policy goes.`);
	const meta = `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(policy())}">`;
	const at = head.index + head[0].length;
	return filled.slice(0, at) + meta + filled.slice(at);
}
