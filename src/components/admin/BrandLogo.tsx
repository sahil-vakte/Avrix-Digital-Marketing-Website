import Image from "next/image";

export function BrandLogo({ reverse = false }: { reverse?: boolean }) {
  return <Image
    src={reverse ? "/AVRIX-horizontal-reverse-500px.png" : "/AVRIX-horizontal-colour-500px.png"}
    width={500} height={107} className="avrix-logo" alt="AVRIX" unoptimized priority
  />;
}
