import { useCallback, useEffect, useState } from "react";
import { useAccount, useConnect, useDisconnect, useSwitchChain } from "wagmi";
import { sepolia } from "wagmi/chains";
import { LC, TOKEN, read, send, fmt, shortAddr, errMsg, EXPLORER } from "./lc";
import CreateLC from "./components/CreateLC";
import LCTable from "./components/LCTable";
import LCDetail from "./components/LCDetail";
import TxLog from "./components/TxLog";

const ROLE_KEYS = {
  importer: ["IMPORTER_ROLE", "Importer"],
  exporter: ["EXPORTER_ROLE", "Exporter"],
  issuing: ["ISSUING_BANK_ROLE", "Issuing Bank"],
  advising: ["ADVISING_BANK_ROLE", "Advising Bank"],
};

export default function App() {
  const { address, isConnected, chainId } = useAccount();
  const { connectors, connect } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  const [roles, setRoles] = useState({});
  const [balance, setBalance] = useState(0n);
  const [lcs, setLcs] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [msg, setMsg] = useState("");
  const [txs, setTxs] = useState(() => JSON.parse(localStorage.getItem("txs") || "[]"));

  const logTx = (label, hash) =>
    setTxs((prev) => {
      const next = [{ label, hash, at: new Date().toISOString() }, ...prev];
      localStorage.setItem("txs", JSON.stringify(next));
      return next;
    });

  const refresh = useCallback(async () => {
    if (!address) return;
    try {
      const r = {};
      for (const [k, [name]] of Object.entries(ROLE_KEYS)) {
        const role = await read(LC, name);
        r[k] = await read(LC, "hasRole", [role, address]);
      }
      setRoles(r);
      setBalance(await read(TOKEN, "balanceOf", [address]));
      const n = Number(await read(LC, "lcCount"));
      const list = [];
      for (let id = 1; id <= n; id++) list.push(await read(LC, "getLC", [BigInt(id)]));
      setLcs(list);
    } catch (e) {
      setMsg(errMsg(e));
    }
  }, [address]);

  useEffect(() => { refresh(); }, [refresh]);

  const faucet = async () => {
    try { logTx("faucet tUSD", await send(TOKEN, "faucet")); await refresh(); }
    catch (e) { setMsg(errMsg(e)); }
  };

  const selected = lcs.find((l) => l.id === selectedId);

  if (!isConnected)
    return (
      <div className="wrap">
        <h1>TradeLC – Quản lý L/C bằng smart contract</h1>
        <button onClick={() => connect({ connector: connectors[0] })}>Kết nối MetaMask</button>
      </div>
    );

  return (
    <div className="wrap">
      <h1>TradeLC – Quản lý L/C bằng smart contract</h1>

      <div className="bar">
        <span>Ví: <b>{shortAddr(address)}</b></span>
        <span>Số dư: <b>{fmt(balance)} tUSD</b></span>
        <button onClick={faucet}>Nhận tUSD test</button>
        <button onClick={refresh}>Tải lại</button>
        <button onClick={() => disconnect()}>Ngắt kết nối</button>
        <a href={`${EXPLORER}/address/${LC.address}`} target="_blank" rel="noreferrer">Contract trên Etherscan</a>
      </div>

      {chainId !== sepolia.id && (
        <p className="err">Sai mạng. <button onClick={() => switchChain({ chainId: sepolia.id })}>Chuyển sang Sepolia</button></p>
      )}

      <div className="bar">
        Vai trò:
        {Object.entries(ROLE_KEYS).map(([k, [, label]]) => (
          <span key={k} className={roles[k] ? "badge on" : "badge"}>{label}</span>
        ))}
      </div>

      {msg && <p className="err">{msg}</p>}

      {roles.importer && <CreateLC refresh={refresh} logTx={logTx} />}

      <h2>Danh sách L/C</h2>
      <LCTable lcs={lcs} selectedId={selectedId} onSelect={setSelectedId} />

      {selected && (
        <LCDetail lc={selected} address={address} roles={roles} refresh={refresh} logTx={logTx} />
      )}

      <TxLog txs={txs} />
    </div>
  );
}