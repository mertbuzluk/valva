"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { NetworkSwitch } from "./NetworkContext";

const LINKS = [
  ["/", "Eşleştir"],
  ["/radar", "RADAR"],
  ["/tur", "Toplu Tur"],
  ["/asistan", "Asistan"],
] as const;

export function Nav() {
  const path = usePathname();
  return (
    <header className="top">
      <div className="wrap">
        <Link href="/" className="brand">VAL<span>V</span>A</Link>
        <nav className="links">
          {LINKS.map(([href, label]) => (
            <Link key={href} href={href} className={path === href ? "on" : ""}>{label}</Link>
          ))}
        </nav>
        <NetworkSwitch />
      </div>
    </header>
  );
}
