// What a signed-in person who may not see a private page gets, with a 403: page.tsx calls forbidden().
import { Notice } from "../../../components/notice.tsx";
import { Shell } from "./shell.tsx";

/** A notice in the shell. It names nothing of the page, not even its title. */
export default function Forbidden() {
	return (
		<Shell title="Private page">
			<Notice title="You may not see this page" text="It is for some people only. Ask an admin, or whoever gave you the link." />
		</Shell>
	);
}
