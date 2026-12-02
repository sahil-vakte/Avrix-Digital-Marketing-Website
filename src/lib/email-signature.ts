import { randomUUID } from "node:crypto";
import sanitizeHtml from "sanitize-html";
import type { Attachment } from "nodemailer/lib/mailer";

export const signatureLimit = 512 * 1024;
export type SignatureFormat = "html" | "text";

const dimensions = /^(?:0|(?:[0-9]{1,3}(?:\.[0-9]{1,2})?)(?:px|pt|em|rem|%))$/i;
const space = /^(?:-?[0-9]{1,3}(?:[.][0-9]{1,2})?(?:px|pt|em|rem|%)?)(?: +-?[0-9]{1,3}(?:[.][0-9]{1,2})?(?:px|pt|em|rem|%)?){0,3}$/i;
const colour = /^(?:#[0-9a-f]{3,8}|[a-z]{1,20}|rgba?\([0-9.,% ]{3,36}\))$/i;
const border = /^(?:none|0|[0-9]{1,2}px (?:solid|dotted|dashed) (?:#[0-9a-f]{3,8}|[a-z]{1,20}|rgba?\([0-9.,% ]{3,36}\)))$/i;

function styleRules() {
  const rules: Record<string, RegExp[]> = {
    color: [colour], "background-color": [colour], "border-color": [colour],
    "font-family": [/^[a-z0-9 ,"'-]{1,200}$/i],
    "font-size": [dimensions], "font-weight": [/^(?:normal|bold|[1-9]00)$/i],
    "font-style": [/^(?:normal|italic|oblique)$/i],
    "line-height": [dimensions, /^[0-9](?:\.[0-9]{1,2})?$/],
    "text-align": [/^(?:left|right|center|justify)$/i],
    "vertical-align": [/^(?:top|middle|bottom|baseline|super|sub)$/i],
    "text-decoration": [/^(?:none|underline|line-through)$/i],
    "white-space": [/^(?:normal|nowrap|pre-wrap)$/i],
    display: [/^(?:block|inline|inline-block|table|table-cell)$/i],
    "border-collapse": [/^(?:collapse|separate)$/i],
    "letter-spacing": [space], "border-radius": [space], "border-spacing": [space],
    width: [dimensions], height: [dimensions], "max-width": [dimensions],
  };
  for (const side of ["", "-top", "-right", "-bottom", "-left"]) {
    rules["margin" + side] = [space];
    rules["padding" + side] = [space];
    rules["border" + side] = [border];
  }
  return rules;
}

function embeddedImage(src: string) {
  const match = /^data:image\/(png|jpeg|gif);base64,([a-z0-9+/=\s]+)$/i.exec(src);
  if (!match) return null;
  const subtype = match[1].toLowerCase();
  const encoded = match[2].replace(/\s/g, "");
  const content = Buffer.from(encoded, "base64");
  if (!content.length || content.toString("base64").replace(/=+$/, "") !== encoded.replace(/=+$/, "")) return null;
  const valid = subtype === "png" ? content.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
    : subtype === "jpeg" ? content.subarray(0, 3).toString("hex") === "ffd8ff"
      : /^(?:GIF87a|GIF89a)$/.test(content.subarray(0, 6).toString("ascii"));
  return valid ? { subtype, content } : null;
}

function hostedImage(src: string) {
  try {
    const url = new URL(src);
    return url.protocol === "https:" && !url.username && !url.password &&
      !/\.(?:svgz?|webp|avif|ico|bmp|tiff?|heic)(?:$|[?#])/i.test(url.pathname);
  } catch { return false; }
}

function safeLink(href: string) {
  return /^(?:https?:\/\/[^\s]+|mailto:[^\s]+|tel:[+0-9(). -]+)$/i.test(href);
}

export function plainSignatureHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/\r\n?|\n/g, "<br>");
}

export function cleanSignature(value: string, format: SignatureFormat) {
  if (Buffer.byteLength(value, "utf8") > signatureLimit) throw new RangeError("Signature must be 512 KB or smaller.");
  if (!value.trim()) return "";
  const cleaned = sanitizeHtml(format === "text" ? plainSignatureHtml(value) : value, {
    allowedTags: ["a", "b", "blockquote", "br", "center", "div", "em", "font", "hr", "i", "img", "li",
      "ol", "p", "s", "small", "span", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th",
      "thead", "tr", "u", "ul"],
    nonTextTags: ["script", "style", "textarea", "option", "iframe", "form", "object", "svg", "math", "head", "noscript"],
    allowedAttributes: {
      "*": ["style", "align", "valign", "dir"],
      a: ["href"], img: ["src", "alt", "width", "height"],
      font: ["face", "color", "size"],
      table: ["width", "height", "cellpadding", "cellspacing", "border", "bgcolor", "role"],
      td: ["width", "height", "colspan", "rowspan", "bgcolor"],
      th: ["width", "height", "colspan", "rowspan", "bgcolor"],
    },
    allowedSchemes: ["https", "http", "mailto", "tel"],
    allowedSchemesByTag: { img: ["https", "data"] },
    allowProtocolRelative: false,
    allowedStyles: { "*": styleRules() },
    transformTags: {
      a: (tagName, attribs) => {
        if (!safeLink(attribs.href ?? "")) delete attribs.href;
        return { tagName, attribs };
      },
      img: (tagName, attribs) => {
        const src = attribs.src ?? "";
        if (!hostedImage(src) && !embeddedImage(src)) delete attribs.src;
        return { tagName, attribs };
      },
    },
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
  });
  const hasContent = /<img\b/i.test(cleaned) || sanitizeHtml(cleaned, { allowedTags: [], allowedAttributes: {} })
    .replace(/&nbsp;|&#160;/gi, " ").trim();
  if (!hasContent) return "";
  const html = /<[a-z]/i.test(cleaned) ? cleaned : "<div>" + cleaned + "</div>";
  if (Buffer.byteLength(html, "utf8") > signatureLimit) throw new RangeError("Signature must be 512 KB or smaller.");
  return html;
}

export function signatureHtml(value: string | null | undefined) {
  if (!value) return "";
  return /<[a-z][a-z0-9]*(?:\s|\/?>)/i.test(value) ? value : plainSignatureHtml(value);
}

export function prepareSignature(value: string | null | undefined) {
  const html = cleanSignature(signatureHtml(value), "html");
  const attachments: Attachment[] = [];
  const cids = new Map<string, string>();
  const inline = html.replace(/(<img\b[^>]*?\bsrc=")(data:image\/[^"]+)(")/gi, (match, prefix, source, suffix) => {
    const image = embeddedImage(source);
    if (!image) return match;
    let cid = cids.get(source);
    if (!cid) {
      cid = randomUUID() + "@avrix-signature";
      cids.set(source, cid);
      attachments.push({ cid, content: image.content, contentType: "image/" + image.subtype,
        filename: "signature-" + attachments.length + "." + image.subtype, contentDisposition: "inline" });
    }
    return prefix + "cid:" + cid + suffix;
  });
  return { html: inline, attachments };
}
