// The brand as app.config.ts sets it: the logo, or the name's first letter in a tile, and the name.
import { brand } from "../app.config.ts";

/** The brand's mark and name. */
export function Brand() {
	return (
		<span className="brand">
			{brand.logo ? (
				<img className="brand-mark" src={brand.logo} alt="" />
			) : (
				<span className="brand-mark" aria-hidden="true">
					{brand.name.charAt(0).toUpperCase()}
				</span>
			)}
			<span className="brand-name">{brand.name}</span>
		</span>
	);
}
