// Times as the agent reads them. Every time the agent sees is in the project's time zone, `timezone` in agentx.json, or the machine's when that names
// none: the coordinator runs in it, with `TZ`, and so does every process it starts.

/** A time as the agent reads it, in the time zone of this process: "Wednesday 2026-11-11 21:59:54 GMT+5:30". */
export function dayDateTime(time: number): string {
	const parts = new Intl.DateTimeFormat("en-US", {
		weekday: "long",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
		timeZoneName: "shortOffset",
	}).formatToParts(time);
	const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((found) => found.type === type)?.value;
	return `${part("weekday")} ${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")} ${part("timeZoneName")}`;
}
