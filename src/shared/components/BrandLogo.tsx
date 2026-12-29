export function BrandLogo({ variant = "header" }: { variant?: "header" | "auth" }) {
  return (
    <span className={variant === "auth" ? "ec-auth-monogram" : "brand-mark"} aria-hidden="true">
      <img src="/logo-mark.png" alt="" />
    </span>
  );
}
