// A page that says why there is nothing to show, with a link back to the apps: the 404 and an agent's page's 403.
import Link from "next/link";

/** The notice's title and its line, under the header the page has. */
export function Notice({ title, text }: { title: string; text: string }) {
	return (
		<main className="notice-page">
			<h1 className="title-lg">{title}</h1>
			<p className="caption">{text}</p>
			<p className="caption">
				<Link href="/">Back to your apps</Link>
			</p>
		</main>
	);
}
