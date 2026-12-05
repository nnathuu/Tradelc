import { readContract, writeContract, waitForTransactionReceipt } from "wagmi/actions";
import { formatUnits } from "viem";
import { config } from "./wagmi";
import deployed from "./contracts/contracts.json";

export const LC = { address: deployed.lc.address, abi: deployed.lc.abi };
export const TOKEN = { address: deployed.token.address, abi: deployed.token.abi };
export const EXPLORER = "https://sepolia.etherscan.io";
export const API = import.meta.env.VITE_API_URL || "http://localhost:4000";
const GATEWAY = import.meta.env.VITE_IPFS_GATEWAY || "https://ipfs.io/ipfs/";

export const STATUS_VI = [
  "—", "Chờ duyệt", "Bị từ chối", "Đã duyệt (chờ ký quỹ)", "Đã ký quỹ",
  "Đã nộp chứng từ", "Chứng từ hợp lệ", "Đã giải ngân", "Đã hủy", "Đã hoàn tiền (quá hạn)",
];

export const read = (c, functionName, args = []) => readContract(config, { ...c, functionName, args });

export async function send(c, functionName, args = []) {
  const hash = await writeContract(config, { ...c, functionName, args });
  const receipt = await waitForTransactionReceipt(config, { hash });
  if (receipt.status !== "success") throw new Error("Giao dịch thất bại");
  return hash;
}

export const fmt = (n) => formatUnits(n, 6);
export const shortAddr = (a) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export const fmtTime = (ts) => new Date(Number(ts) * 1000).toLocaleString("vi-VN");
export const errMsg = (e) => e?.shortMessage || e?.message || String(e);
export const ipfsToHttp = (uri) => (uri.startsWith("ipfs://") ? GATEWAY + uri.slice(7) : uri);

export async function uploadDoc(file, lcId, uploader) {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("lcId", String(lcId));
  fd.append("uploader", uploader);
  const r = await fetch(`${API}/api/documents`, { method: "POST", body: fd });
  if (!r.ok) throw new Error((await r.json()).error || "Upload lỗi");
  return r.json();
}