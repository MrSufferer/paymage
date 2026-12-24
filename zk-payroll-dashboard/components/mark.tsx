import Image from "next/image";

// Official artwork, bundled locally. The Stellar favicon was converted to PNG.
// https://stellar.org/favicon.ico
// https://blend.capital — https://cdn.prod.website-files.com/63ff7d58715f3d565376d770/6a7110f9c566f7a6e8510895_blend.logo-gg%403x.png
// https://www.base.org/base-brand.zip — The Square/Base_square_blue.svg
// https://www.circle.com/brand — https://6778953.fs1.hubspotusercontent-na1.net/hubfs/6778953/Pressroom/brandkit/logo-downloads/circle-logo-2024.zip (circle-icon.svg)
// https://6778953.fs1.hubspotusercontent-na1.net/hubfs/6778953/Pressroom/brandkit/logo-downloads/usdc.zip (USDC Token.svg)
const marks = {
  XLM: "stellar.png",
  USDC: "usdc.svg",
  Circle: "circle.svg",
  Blend: "blend.png",
  Base: "base.svg",
};

export function Mark({ name }: { name: keyof typeof marks }) {
  return (
    <Image
      className="mark"
      src={"/marks/" + marks[name]}
      alt=""
      width={22}
      height={22}
      unoptimized
    />
  );
}
