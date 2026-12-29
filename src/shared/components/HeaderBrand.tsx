import { Link } from "react-router-dom";
import { BrandLogo } from "./BrandLogo";

export function HeaderBrand({ to }: { to: string }) {
  return (
    <Link className="candidate-header-brand" to={to} aria-label="Election Command home">
      <BrandLogo />
      <span>
        <strong>Election Command</strong>
      </span>
    </Link>
  );
}
