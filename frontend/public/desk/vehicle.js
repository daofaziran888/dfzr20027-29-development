import { $, notify } from "./client.js";
import * as core from "./load-core.js";

const IDS = core.SCENARIO_IDS;
const OPERATOR = "何涛";

let state = core.loadState();
let selectedCode = IDS.loadingSlipCode;
let boardVehicle = IDS.qualifiedVehicleId;
let boardMessage = { kind: "", text: "" };

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[ch];
  });
}

function assetCode(id) {
  if (!id) return "—";
  return core.assetById(state, id)?.code ?? id;
}

function commit(result) {
  if (!result.ok) {
    notify(result.message, true);
    render();
    return false;
  }
  state = result.state;
  try {
    core.saveState(state);
  } catch (err) {
    notify(`业务已处理但本机保存失败：${err.message}`, true);
  }
  notify(result.duplicated ? `幂等返回：${result.message}` : result.message);
  render();
  return true;
}

function badgeFor(asset) {
  if (core.isIssuanceReady(asset)) return `<span class="vl-badge ok">已核载重 · 可做接收端</span>`;
  if (asset.ratedLoadKg !== null) return `<span class="vl-badge warn">已申报待核准 · 不发装备</span>`;
  return `<span class="vl-badge block">暂无载重资料 · 不发任何装备</span>`;
}

function renderStats() {
  const snap = core.vehicleLoadSnapshot(state);
  $("stats").innerHTML = [
    ["候选车", `${snap.candidateCount}（已核 ${snap.readyCandidateCount} / 未核 ${snap.unratedCandidateCount}）`],
    ["待装联 / 公斤", `${snap.pendingSlipCount} / ${snap.pendingKg}`],
    ["旧车当前实装", `${snap.oldVehicleLoadedKg} 公斤`],
    ["改装联 / 签认", `${snap.transferCount} / ${snap.signoffCount}`],
    ["300 守恒", snap.balanced ? "平衡" : "异常"],
    ["台账事件", `${snap.eventCount} 条`],
  ]
    .map(([label, value]) => `<div class="vl-stat"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`)
    .join("");
}

function renderOriginal() {
  const recon = core.reconcileOriginalWeights(state, IDS.originalWeighingCode);
  $("orig-code").textContent = recon.code;
  $("orig-summary").innerHTML = `已实装基线 <strong data-testid="m-orig-total">${recon.totalKg}</strong> 公斤（台账核对 ${recon.loadedTotalKg} 公斤）；本机签认 ${recon.signoffCount} 条 / ${recon.signoffTotalKg} 公斤。`;
  $("orig-items").innerHTML = `<table class="vl-table" data-testid="m-orig-table">
    <thead><tr><th>原件</th><th>物品</th><th>实称</th><th>称重/装车时刻</th><th>装车</th></tr></thead>
    <tbody>${recon.items
      .map(
        (item) => `<tr data-testid="m-orig-item-${esc(item.code)}">
          <td>${esc(item.code)}</td><td>${esc(item.label)}</td><td>${item.weightKg}</td>
          <td>${core.timeLabel(item.weighedAt)}<br><small>${core.timeLabel(item.loadedAt)}</small></td>
          <td>${esc(assetCode(item.loadedVehicleId))}</td></tr>`,
      )
      .join("")}</tbody></table>`;
}

function renderCandidates() {
  const candidates = state.assets.filter((a) => a.kind === "候选车");
  $("candidate-list").innerHTML = candidates
    .map(
      (asset) => `<article class="vl-asset ${core.isIssuanceReady(asset) ? "ready" : ""}" data-testid="m-candidate-${esc(asset.code)}">
        <div><strong>${esc(asset.code)}</strong> ${badgeFor(asset)}</div>
        <p class="vl-muted">${esc(asset.name)}｜额定：${asset.ratedLoadKg === null ? "无资料" : `${asset.ratedLoadKg} 公斤`}｜资质：${asset.qualified ? "符合" : "待核"}${asset.driver ? `｜司机 ${esc(asset.driver)}` : ""}</p>
        <p class="vl-muted">${esc(asset.qualificationNote ?? "")}</p>
        ${
          core.isIssuanceReady(asset)
            ? ""
            : `<div class="vl-approve">
                <input data-approve-input="${esc(asset.id)}" inputmode="decimal" data-testid="m-approve-input" placeholder="录入 ${esc(asset.code)} 核准额定公斤，如 1000" />
                <button type="button" data-act="approve" data-id="${esc(asset.id)}" data-testid="m-approve-${esc(asset.code)}">核载重通过</button>
              </div>`
        }
      </article>`,
    )
    .join("");
}

function renderBoardingOptions() {
  const select = $("board-vehicle");
  select.innerHTML = state.assets
    .map(
      (asset) =>
        `<option value="${esc(asset.id)}"${asset.id === boardVehicle ? " selected" : ""}>${esc(asset.code)}（${esc(asset.kind)}${asset.ratedLoadKg === null ? "，无额定" : `，额定${asset.ratedLoadKg}kg`}）</option>`,
    )
    .join("");
  const result = $("board-result");
  result.className = `vl-result ${boardMessage.kind}`;
  result.textContent = boardMessage.text;
}

function renderPending() {
  const views = core.listPendingLoads(state);
  $("pending-list").innerHTML = views.length
    ? views
        .map(
          (view) => `<article class="vl-pending" data-testid="m-pending-row-${esc(view.code)}" data-over="${(view.overKg ?? 0) > 0}">
        <strong data-testid="m-pending-code">${esc(view.code)}</strong>
        <p class="vl-muted">关联原称重联 ${esc(view.originalWeighingCode)} · 原承接车 ${esc(view.vehicleCode)}</p>
        <div class="vl-cap">
          <div>现在额定：<strong>${view.rating.kg === null ? "暂无资料" : `${view.rating.kg} 公斤`}</strong><br><small>${esc(view.rating.basis)}</small></div>
          <div>已实装：<strong data-testid="m-pending-loaded">${view.loadedKg} 公斤</strong></div>
          <div>当前剩额：<strong>${view.remainingKg === null ? "—" : `${view.remainingKg} 公斤`}</strong></div>
          <div>待装（旧车/他车）：<strong>${view.outstandingKg}（${view.oldOutstandingKg} / ${view.otherOutstandingKg}）</strong></div>
          ${(view.overKg ?? 0) > 0 ? `<div class="over">超出当前剩额：<strong data-testid="m-pending-over">${view.overKg} 公斤</strong></div>` : ""}
        </div>
        <ul style="list-style:none;margin:0;padding:0">
          ${view.reasons
            .map((reason) => `<li class="vl-reason ${reason.level}" data-testid="m-reason-${reason.code}">${esc(reason.text)}</li>`)
            .join("")}
        </ul>
      </article>`,
        )
        .join("")
    : `<p class="vl-muted" data-testid="m-pending-empty">暂无待装装载联</p>`;
}

function currentSlip() {
  return state.loadingSlips.find((s) => s.code === selectedCode) ?? state.loadingSlips[0];
}

function renderWorkbench() {
  const slip = currentSlip();
  if (!slip) {
    $("preflight").textContent = "暂无临时装载联";
    $("pieces").innerHTML = "";
    $("recovery").innerHTML = "";
    return;
  }
  selectedCode = slip.code;
  const pre = core.preflightInvocation(state, slip.code);
  $("preflight").setAttribute("data-testid", "m-preflight");
  $("preflight").textContent = pre.message;

  $("pieces").innerHTML = `<table class="vl-table" data-testid="m-pieces-table">
    <thead><tr><th>件号</th><th>说明/重量</th><th>实称</th><th>承接车</th><th>状态</th></tr></thead>
    <tbody>${slip.pieces
      .map(
        (piece) => `<tr data-testid="m-piece-${esc(piece.code)}">
          <td>${esc(piece.code)}</td>
          <td>${esc(piece.label)}<br><strong>${piece.weightKg} 公斤</strong>${piece.weighItemCode ? `<br><small>称重件 ${esc(piece.weighItemCode)}</small>` : ""}</td>
          <td>${piece.weighed ? `是<br><small>${core.timeLabel(piece.weighedAt)}</small>` : "否（未实称）"}</td>
          <td>${esc(assetCode(piece.targetVehicleId))}</td>
          <td data-testid="m-piece-status">${esc(piece.status)}${piece.transferSlipCode ? `<br><small>${esc(piece.transferSlipCode)}</small>` : ""}</td>
        </tr>`,
      )
      .join("")}</tbody></table>`;

  const recovery = core.recoveryPlan(state, slip.code);
  $("recovery").innerHTML = `<h2 style="font-size:15px;margin:14px 0 6px">断线重开恢复清单</h2>
    <p class="vl-muted" data-testid="m-recovery-summary">待办：改车 ${recovery.summary.change} · 退载 ${recovery.summary.return} · 发放 ${recovery.summary.issue} · 核对 ${recovery.summary.check} · 已办结 ${recovery.summary.done}</p>
    ${recovery.items
      .map(
        (item) => `<div class="vl-recovery-item" data-testid="m-recovery-item-${esc(item.pieceCode)}">
          <span class="vl-tag ${item.action ?? "done"}">${item.action ?? "已办结"}</span>
          <strong>${esc(item.label)}</strong>（${item.weightKg} 公斤 → ${esc(item.targetCode ?? "—")}）
          <p class="vl-muted">${esc(item.reason)}</p>
        </div>`,
      )
      .join("")}
    ${recovery.warnings.length ? `<ul class="vl-reason block" style="list-style:none">${recovery.warnings.map((w) => `<li>⚠ ${esc(w)}</li>`).join("")}</ul>` : ""}`;
}

function renderSignoffs() {
  $("signoff-list").innerHTML = [...state.signoffs]
    .reverse()
    .map(
      (signoff) => `<li data-testid="m-signoff-${esc(signoff.code)}">
        <strong>${esc(signoff.code)}</strong> · ${signoff.weightKg} 公斤 · ${esc(signoff.signer)} · ${core.timeLabel(signoff.signedAt)}
        · 关联 ${esc(signoff.weighingCode)} · <span class="vl-local">已存本机${esc(signoff.storage)}</span>
      </li>`,
    )
    .join("");
}

function renderLedger() {
  const ledger = core.reconcileLedger(state);
  $("ledger-summary").innerHTML = `重量守恒：<strong class="${ledger.balanced ? "ok" : "error"}" data-testid="m-ledger-balance" style="color:${ledger.balanced ? "#14532d" : "#a22b28"}">${ledger.balanced ? "各件合计恒等于原 300 公斤" : "守恒异常"}</strong>；原 350 基线 <strong data-testid="m-ledger-original">${ledger.originalLoadedKg}</strong> 公斤；台账事件 ${ledger.eventCount} 条。`;
  $("transfer-list").innerHTML = state.transferSlips.length
    ? `<table class="vl-table" data-testid="m-transfer-table"><thead><tr><th>改装联</th><th>改车</th><th>重量</th><th>状态</th><th>时间</th></tr></thead><tbody>
      ${[...state.transferSlips]
        .reverse()
        .map(
          (t) => `<tr data-testid="m-transfer-${esc(t.code)}"><td>${esc(t.code)}<br><small>${esc(t.originalWeighingCode)}</small></td><td>${esc(assetCode(t.fromVehicleId))} → ${esc(assetCode(t.toVehicleId))}</td><td>${t.weightKg}kg</td><td>${esc(t.status)}</td><td>${core.timeLabel(t.createdAt)}</td></tr>`,
        )
        .join("")}</tbody></table>`
    : `<p class="vl-muted" data-testid="m-transfer-empty">尚无改装联</p>`;
  $("event-list").innerHTML = [...state.events]
    .slice(-12)
    .reverse()
    .map(
      (event) => `<li data-testid="m-event-${esc(event.id)}">
        ${core.timeLabel(event.at)}｜<strong>${esc(event.type)}</strong> ${event.weightKg}kg → ${esc(assetCode(event.vehicleId))}｜${esc(event.note ?? "")}
        <br><small class="vl-muted">幂等键 ${esc(event.idempotencyKey)}</small>
      </li>`,
    )
    .join("");
}

function render() {
  renderStats();
  renderOriginal();
  renderCandidates();
  renderBoardingOptions();
  renderPending();
  renderWorkbench();
  renderSignoffs();
  renderLedger();
}

// ---------------- 表单 ----------------
$("reg-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const ok = commit(
    core.registerCandidate(state, {
      plate: $("reg-plate").value,
      vehicleType: $("reg-type").value,
      ratedLoadKg: $("reg-rated").value,
      ratingApproved: $("reg-approved").checked,
      qualified: $("reg-approved").checked,
      driver: $("reg-driver").value,
      operator: OPERATOR,
    }),
  );
  if (ok) $("reg-form").reset();
});

$("board-form").addEventListener("submit", (event) => {
  event.preventDefault();
  boardVehicle = $("board-vehicle").value;
  const result = core.checkBoarding(state, { vehicleId: boardVehicle, weightKg: $("board-weight").value });
  boardMessage = { kind: result.allowed ? "ok" : "error", text: result.message };
  renderBoardingOptions();
  notify(result.message, !result.allowed);
});

$("sign-form").addEventListener("submit", (event) => {
  event.preventDefault();
  commit(
    core.signWeighing(state, {
      weighingCode: IDS.originalWeighingCode,
      weightKg: $("sign-weight").value || undefined,
      signer: $("signer").value,
      device: "phone-local",
      storage: "localStorage",
    }),
  );
});

// ---------------- 动作委托 ----------------
document.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-act]");
  if (!button) return;
  const act = button.dataset.act;
  try {
    if (act === "approve") {
      const id = button.dataset.id;
      const input = document.querySelector(`[data-approve-input="${CSS.escape(id)}"]`);
      commit(core.approveCandidateRating(state, id, { ratedLoadKg: input?.value ?? "", approver: OPERATOR }));
      return;
    }
    if (act === "split") {
      const proposal = core.proposeSplit(state, selectedCode);
      if (!proposal.ok) {
        notify(proposal.message, true);
        return;
      }
      commit(
        core.splitPendingLoad(state, {
          slipCode: selectedCode,
          operator: "王强（库管）",
          pieces: proposal.pieces.map((p) => ({
            weightKg: p.weightKg,
            targetVehicleId: p.targetVehicleId,
            signer: "王强（库管）",
          })),
        }),
      );
      return;
    }
    if (act === "transfer-all") {
      const pre = core.preflightInvocation(state, selectedCode);
      const targetId = pre.readyAlternative?.id ?? IDS.qualifiedVehicleId;
      commit(
        core.submitVehicleChange(state, {
          slipCode: selectedCode,
          toVehicleId: targetId,
          weightKg: IDS.pendingKg,
          operator: OPERATOR,
          reason: "库管同意开具改装联，原300全部改给已核准合格车",
        }),
      );
      return;
    }
    if (act === "issue-250" || act === "issue-50") {
      const weight = act === "issue-250" ? 250 : 50;
      const slip = currentSlip();
      const piece = slip?.pieces.find((p) => p.weightKg === weight);
      if (!piece) {
        notify(`当前联上没有 ${weight} 公斤件，请先执行拆分`, true);
        return;
      }
      commit(
        core.attemptIssue(state, {
          slipCode: slip.code,
          pieceCode: piece.code,
          vehicleId: piece.targetVehicleId ?? slip.vehicleId,
          operator: OPERATOR,
        }),
      );
      return;
    }
    if (act === "change-50") {
      const slip = currentSlip();
      const piece50 = slip?.pieces.find((p) => p.weightKg === 50);
      if (!piece50) {
        notify("当前联上没有 50 公斤余件，请先拆分", true);
        return;
      }
      commit(
        core.submitVehicleChange(state, {
          slipCode: slip.code,
          toVehicleId: IDS.qualifiedVehicleId,
          pieceCodes: [piece50.code],
          operator: OPERATOR,
          reason: "冲突处置：250 已装旧车，仅把剩余 50 开改装联改给合格车",
        }),
      );
      return;
    }
    if (act === "return-250") {
      const slip = currentSlip();
      const piece250 = slip?.pieces.find((p) => p.weightKg === 250);
      if (!piece250) {
        notify("当前联上没有 250 公斤件", true);
        return;
      }
      if (piece250.status !== "已实装") {
        notify(`250 件当前状态为「${piece250.status}」，只有已实装件需要退载`, false);
        return;
      }
      commit(
        core.returnLoad(state, {
          vehicleId: piece250.targetVehicleId ?? IDS.oldTractorId,
          pieceCode: piece250.code,
          slipCode: slip.code,
          weightKg: 250,
          reason: "两边办理冲突，按库管处置先退载已装 250",
          operator: OPERATOR,
        }),
      );
      return;
    }
    if (act === "reopen") {
      const view = core.reopenSlip(state, selectedCode);
      if (!view) {
        notify("装载联不存在，无法重开", true);
        return;
      }
      const s = view.recovery.summary;
      notify(`已重开 ${view.slip.code}（只读未扣量）：改车 ${s.change}、退载 ${s.return}、发放 ${s.issue}、核对 ${s.check}、办结 ${s.done}`);
      render();
      return;
    }
    if (act === "export") {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "vehicle-load-state.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      notify("已导出本机车辆装载核对 JSON");
      return;
    }
    if (act === "reset") {
      if (!window.confirm("确定恢复示例剧本？本机核对记录将被重置。")) return;
      state = core.resetState();
      boardMessage = { kind: "", text: "" };
      notify("已恢复示例剧本：900/600 挂斗、350 已实装、300 待装");
      render();
    }
  } catch (err) {
    notify(err instanceof Error ? err.message : "操作失败", true);
  }
});

render();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => notify("离线启动未就绪，请联网重开一次", true));
}
