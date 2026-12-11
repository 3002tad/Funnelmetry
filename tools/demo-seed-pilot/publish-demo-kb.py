#!/usr/bin/env python3
"""Publish/retrieve a derived DB-GPT KB document from the active PostgreSQL release.

Runs on the VPS operator host with Docker CLI and localhost Pipeline/DB-GPT APIs.
The admin password is read from a pre-existing root-owned file and never printed.
"""
import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.request import Request, urlopen

RELEASE = "demo-commerce-analysis@1.2.4"
GUIDE_REVISION = "2026-12-11.1"
DEFINITION_SHA = "47faadb3643405a7c9e3579b3e2a40280e6e02dc97a0ce9d8f7e77e5b0adad7e"
LEGACY_EMBEDDING_MODEL = "text-embedding-v3"
DEFAULT_EMBEDDING_MODEL = "qwen3.7-text-embedding"
API = "http://127.0.0.1:5670"
PIPELINE = "http://127.0.0.1:31080"
PIPELINE_HOST = os.environ.get("SWARM_PUBLIC_DOMAIN", "analyst.entidi.io.vn")

def read_release():
    containers = subprocess.check_output([
        "docker", "ps", "-q", "--filter",
        "label=com.docker.swarm.service.name=funnelmetry_vps_live_postgres",
    ], text=True).splitlines()
    if len(containers) != 1:
        raise RuntimeError("expected exactly one Pipeline PostgreSQL container")
    query = (
        "SET ROLE funnelmetry_ai_agent; "
        "SELECT row_to_json(x) FROM "
        "(SELECT release_id,definition,sha256,status FROM funnelmetry_demo.semantic_release) x;"
    )
    output = subprocess.check_output([
        "docker","exec","-i",containers[0],"psql","-X","-A","-t",
        "-v","ON_ERROR_STOP=1","-U","funnelmetry","-d","funnelmetry_handoff","-c",query,
    ], text=True)
    rows = [json.loads(line) for line in output.splitlines() if line.startswith("{")]
    if len(rows) != 1 or rows[0]["release_id"] != RELEASE or rows[0]["sha256"] != DEFINITION_SHA or rows[0]["status"] != "ACTIVE_DEMO":
        raise RuntimeError("active demo release unavailable or changed")
    return rows[0]["definition"]

def request(url, data, token=None):
    headers = {"Content-Type": "application/json"}
    if url.startswith(PIPELINE + "/"):
        # Traefik selects the Pipeline router by its public hostname.
        headers["Host"] = PIPELINE_HOST
    if token:
        headers["Authorization"] = "Bearer " + token
    encoded = json.dumps(data).encode()
    with urlopen(Request(url, data=encoded, headers=headers), timeout=60) as response:
        return json.load(response)

def acquire_token(path, email):
    with open(path, encoding="utf-8") as stream:
        password = stream.read().strip()
    result = request(PIPELINE + "/api/auth/login", {"email":email,"password":password})
    token = result.get("token")
    if not isinstance(token,str) or not token:
        raise RuntimeError("Pipeline login failed")
    return token

def api(path, payload, token):
    result = request(API + path, payload, token)
    if not result.get("success"):
        raise RuntimeError("DB-GPT API failed at " + path + ": " + str(result.get("err_msg", "unknown"))[:160])
    return result.get("data")

def find_space(name, token):
    matches = [s for s in api("/api/v1/knowledge/space/list",{"name":name},token) if s.get("name")==name]
    if len(matches)>1:
        raise RuntimeError("duplicate knowledge space")
    return matches[0] if matches else None

def find_document(space, name, token):
    page = 1
    while True:
        result = api(f"/api/v1/knowledge/{space}/document/list",{"page":page,"page_size":100},token)
        documents = result.get("data",[])
        for item in documents:
            if item.get("doc_name")==name:
                return item
        if not documents or 100*page>=result.get("total",0):
            return None
        page += 1

def guide(definition):
    lines = [
        "Funnelmetry synthetic demo semantic guide",
        f"Semantic release: {RELEASE}; PostgreSQL definition SHA-256: {DEFINITION_SHA}.",
        f"Derived guide revision: {GUIDE_REVISION}. This revises explanatory text only, not the PostgreSQL semantic release or its bindings.",
        "Numeric and definition authority: funnelmetry_demo.semantic_release, PostgreSQL funnelmetry_handoff.",
        "This document is derived KB guidance. SQL must read the current PostgreSQL views.",
        "Bản đồ hành trình phiên / session journey view map: câu hỏi về phiên xem sản phẩm, phiên bắt đầu checkout, liên kết giỏ hàng và đơn hàng ON phải giữ grain riêng. Đếm tất cả phiên ở funnelmetry_demo.sessions(dataset_id, session_id, started_at). Đếm phiên xem sản phẩm ở funnelmetry_demo.browser_events(dataset_id, session_id, event_type, occurred_at) với event_type='behavior.product_viewed'; đếm phiên bắt đầu checkout cũng ở browser_events với event_type='checkout.started'. Đếm phiên liên kết giỏ ở funnelmetry_demo.cart_links(dataset_id, session_id, cart_id). Đếm bản ghi đơn và bản ghi ON ở funnelmetry_demo.orders(dataset_id, order_id, reference_state). funnelmetry_demo.behavior_events_all không có session_id nên không dùng view đó để đếm phiên. Đếm distinct theo cặp (dataset_id, session_id); các số ở grain khác nhau không tự chứng minh conversion tuần tự.",
        "For both synthetic periods, query funnelmetry_demo.dataset_coverage for historical seed and funnelmetry_demo.gap_dataset_coverage for gap seed; report each result separately. READY_FOR_DEMO verifies fixture counts and session bounds against its manifest, not observed coverage or a source lease.",
        "For synthetic period comparisons, report each declared dataset window from the semantic release. The gap_overlap_status view has a separate purpose documented under Assets.",
        "Synthetic period: [2025-11-01, 2026-11-05) UTC. Browser observed rows are exposed from 2026-11-05 onward.",
        "Synthetic order/payment/fulfillment/price/stock/customer rows are scenario data, not observed Medusa history.",
        "Always join synthetic assets with dataset_id plus entity key. Repeated catalog snapshots otherwise multiply rows.",
        "For PostgreSQL distinct entity counts across datasets use COUNT(DISTINCT (dataset_id, session_id)) or COUNT(DISTINCT (dataset_id, order_id)); do not drop dataset_id when IDs happen to be unique in one fixture.",
        "For synthetic session analysis use sessions(dataset_id, session_id, started_at), browser_events(dataset_id, session_id, event_type, occurred_at) and cart_links(dataset_id, session_id, cart_id, occurred_at). Count all sessions from sessions, not event rows. behavior_events_all combines synthetic and observed events but has no session_id.",
        "funnelmetry_demo.orders has dataset_id, order_id, cart_id, created_at and reference_state. Counting order rows or ON rows needs no session join. The exploratory cart_links-to-orders relationship below describes synthetic session association. A sequential conversion metric requires its own contract.",
        "Tên cột / schema terminology for this release: session time is funnelmetry_demo.sessions.started_at, not session_start. The order-line key is (dataset_id, order_id, line_id) in funnelmetry_demo.order_lines; order_line_id is not a published column. orders.session_id is not a published column either; the cart association described above is a separate exploratory relationship, not a renamed field or a certified funnel join.",
        "cart_links and browser context.cart_linked evidence associate a session with a cart; they do not prove an item was added. An addition requires the corresponding cart.item_added or ADD mutation. Keep the label session with a cart link when only a link was counted.",
        "Historical dataset_coverage has period_start, period_end, demo_status and scope_note. gap_dataset_coverage has dataset_id, demo_status, mismatched_domains and invalid_sessions; it does not have period_start, period_end or scope_note. Inspect the real schema before selecting other columns.",
        "Use event occurred_at, session started_at, order created_at, payment action_at and fulfillment occurred_at separately.",
        "Hourly/day-of-week semantics: the synthetic period boundaries above are UTC. An hour extracted without explicit timezone conversion must not be described as Vietnamese local customer time. Filtering boundaries and grouping must use the same declared timezone. A checkout.started event is a checkout start, not an abandonment fact. Time buckets can span unequal numbers of hours, so total occurrences and per-hour density are distinct measures. Independent session/event/order totals are not a linked sequential funnel.",
        "Search text is an independent demand signal. Observed search-to-cart has insufficient correlation.",
        "Checkout outcome proxy: define the checkout-start cohort, dataset, timezone, linked session/cart keys, observation horizon and observed-through cutoff before comparing sources. A recorded order after checkout is not payment or completion. State whether any recorded order or only reference_state=ON is counted. Do not silently use all future orders for a monthly checkout cohort. A chosen horizon is an exploratory convention, not a certified business definition. Exclude insufficiently observed sessions from the rate denominator and report them separately.",
        "Missing linkage is not observed abandonment: report awaiting-horizon sessions, mature sessions without a cart link, mature linked sessions without an order inside the horizon, and sessions with an order separately. For the linked-session no-order proxy, the denominator is mature linked checkout sessions and the numerator is their subset without an order. Report missing-link coverage against all checkout sessions separately; do not count tracking gaps as confirmed customer exits. Preserve this proxy label in the title, table, recommendations and final answer. A descriptive proxy can be analyzed without publishing an official metric; it is not a certified abandonment or conversion fact.",
        "Source ranking: highest checkout volume, highest no-order count and highest no-order percentage are different criteria. Return separate SQL ranks for each requested criterion, retaining ties and NULL/empty source groups. Rank group rows before adding any total row, and identify the numerator/denominator/horizon associated with each percentage. A source leading checkout volume need not lead the count or percentage without an order. Recommendations are hypotheses for investigation, not causes established by this ranking.",
        "Synthetic payment CAPTURED and REFUNDED actions are supported; observed paid revenue has insufficient binding.",
        "Đơn vị tiền / monetary units: order_lines.unit_amount_minor, order_lines.line_total_minor and payments.amount_minor are minor currency units. The published value measures are grouped by currency; a sum across currencies is not a single comparable monetary amount. A minor-unit number is not already a major-unit price. A display conversion requires the currency and its exponent; this guide does not declare a universal divide-by-100 rule. Ordered line value, CAPTURED and REFUNDED are distinct measures, and reference_state=ON does not replace any of them.",
        "Stocked minus reserved is a physical scenario position, not a sellable Medusa stock measure.",
        "Order reference_state=ON is synthetic state, not proof of paid revenue or live conversion.",
        "Order lifecycle / trạng thái đơn: orders.status='pending' is the stored source status. It does not prove that payment, fulfillment, delivery or reference completion has not happened. Describe the source status literally; analyze order reference_state, payment actions and fulfillment transitions separately using their published definitions. When those sources were not queried, say they were not checked, not that no paid or delivered orders exist. Counting all order records includes both ON and OFF unless an explicit filter says otherwise.",
        "Quality scopes / phạm vi chất lượng: analytical_quality='UNVERIFIED' on an exploration row does not contradict READY_FOR_DEMO for a fixture verified against its manifest. READY_FOR_DEMO verifies fixture counts and session bounds only; it does not certify observed-source lifecycle, production quality or official business metrics. Preserve the row flag and report fixture verification separately only when the applicable coverage/release evidence was actually read. Without that evidence, state that fixture verification was not checked rather than declaring the entire dataset unverified. Synthetic provenance remains explicit regardless of fixture verification.",
        "Monthly November 2026 is only four synthetic days, so compare periods of equal duration when describing trends.",
        "Descriptive rates: cart-linked sessions / sessions is cart-link coverage, not an add-to-cart rate. Order records / sessions and order records / cart-linked sessions are aggregate ratios at different grains, not sequential conversion. A conversion metric requires the same linked cohort, temporal ordering, deduplication, an explicit order reference-state filter and a compatible definition. A pending order status does not establish payment or fulfillment.",
        "Calendar comparisons: first/last weeks inside a month may have fewer observed days; a week number must state its convention (ISO weeks differ from strftime %U). Raw partial-week totals are not comparable to full-week totals. Half-month mean differences and moving averages are descriptive statistics, not significance tests or proof of stable weekly behavior. Statistical significance requires a suitable test, assumptions and uncertainty estimate.",
        "Tham chiếu / reference terminology: KB citations may identify retrieved entries, chunks or slices of a document. Multiple entries can come from the same document; their count does not establish a count of independent documents, independent observations or corroborating sources. A chunk/reference ID is not by itself a document identity or a quality certificate. Document and semantic version provenance must remain explicit when available.",
        "Assets:",
    ]
    lines[-1:-1] = ["Analysis guidance:"] + ["- " + item for item in definition["analysis_guidance"]]
    for asset in definition["assets"]:
        lines.append(f"- {asset['id']}: {asset['view']}; grain {', '.join(asset['grain'])}; fields {', '.join(asset['fields'])}.")
        if asset.get("enums"):
            lines.append("  Case-sensitive enum values: " + json.dumps(asset["enums"], ensure_ascii=False))
        if asset.get("payload_fields"):
            lines.append("  Event JSON fields (event-dependent): " + json.dumps(asset["payload_fields"], ensure_ascii=False))
        if asset.get("limitation"):
            lines.append(f"  Limitation: {asset['limitation']}.")
    lines.append("Declared synthetic UTC intervals (start inclusive, end exclusive):")
    for dataset in definition["datasets"]:
        lines.append(f'- {dataset["dataset_id"]}: [{dataset["start"]}, {dataset["end_exclusive"]}).')
    lines.append("Relationships:")
    for rel in definition["relationships"]:
        lines.append(f"- {rel['from']} -> {rel['to']}: keys {', '.join(rel['keys'])}; {rel['cardinality']}; {rel['safe_aggregation']}.")
    lines.append("An empty filtered query does not establish missing source data; check exact enum values, event payload keys and join coverage. Independent view/cart/order counts are not an ordered conversion cohort. Distinguish orders, lines, quantity and mutation counts; state incomplete objectives without inventing causes.")
    lines.append("Measures:")
    for measure in definition["measures"]:
        lines.append(f"- {measure['id']}: {measure['expression']} on {measure['asset']}; {measure['unit']}.")
    return "\n".join(lines) + "\n"


def demo_space_retention(spaces, current, keep_latest):
    """Keep the indexed current guide and the newest previous demo revisions."""
    if keep_latest < 1:
        raise ValueError("keep_latest must be positive")
    candidates = [s for s in spaces if isinstance(s.get("name"), str)
                  and s["name"].startswith("funnelmetry-demo-") and s["name"] != current]
    def order(space):
        created = str(space.get("gmt_created") or space.get("created_at") or "")
        identifier = int(space.get("id") or 0)
        if not created and not identifier and keep_latest > 1:
            raise ValueError("cannot determine creation order of demo KB")
        return created, identifier
    candidates.sort(key=order, reverse=True)
    retained = {current, *(s["name"] for s in candidates[:keep_latest-1])}
    return sorted({s["name"] for s in candidates} - retained), sorted(retained)

def verify_golden_sql(token):
    base = Path(__file__).resolve().parent
    sql = (base / "demo-golden-v2.sql").read_text(encoding="utf-8")
    answers = json.loads((base / "demo-golden-v2-answers.json").read_text(encoding="utf-8"))
    expected = {answer["id"]: answer for answer in answers["answers"]}
    blocks = re.findall(r"(?ms)^-- (Q\d{2})\b[^\n]*\n(.*?)(?=^-- Q\d{2}\b|\Z)", sql)
    if len(blocks) != 15 or len(expected) != 15:
        raise RuntimeError("golden benchmark must contain exactly 15 questions")
    for question_id, block in blocks:
        statement = "\n".join(line for line in block.splitlines() if not line.lstrip().startswith("--")).strip()
        if not statement.endswith(";"):
            raise RuntimeError("missing SQL terminator in " + question_id)
        result = api("/api/v1/editor/sql/run", {"db_name":"funnelmetry_handoff","sql":statement[:-1]}, token)
        values = result.get("values") if isinstance(result, dict) else None
        if result.get("result_info") or not values or len(values) != 1 or len(values[0]) != 1:
            raise RuntimeError("DB-GPT SQL execution failed for " + question_id)
        raw_value = values[0][0]
        try:
            actual = json.loads(raw_value)
        except json.JSONDecodeError:
            # The DB-GPT SQL editor stringifies psycopg's decoded jsonb dict.
            actual = ast.literal_eval(raw_value)
        if not isinstance(actual, dict):
            raise RuntimeError("unexpected DB-GPT SQL answer type for " + question_id)
        baseline = dict(expected[question_id])
        if question_id == "Q15":
            # Observed rows can arrive after the answer snapshot was recorded.
            actual.pop("observed_browser_events_after_boundary", None)
            baseline.pop("observed_browser_events_after_boundary", None)
        if actual != baseline:
            raise RuntimeError("DB-GPT SQL answer differs from fixture baseline for " + question_id)
    return len(blocks)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["check","publish","verify","list-old","prune-old"])
    parser.add_argument("--password-file", required=True)
    parser.add_argument("--email", default="admin@example.local")
    parser.add_argument("--keep-latest", type=int, default=1,
                        help="Number of demo KB revisions to retain when pruning")
    parser.add_argument("--embedding-model", default=DEFAULT_EMBEDDING_MODEL,
                        help="Embedding model configured in DB-GPT for indexing and retrieval")
    args = parser.parse_args()
    embedding_model = args.embedding_model
    if args.keep_latest < 1:
        parser.error("--keep-latest must be positive")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]*", embedding_model):
        parser.error("invalid embedding model name")
    definition = read_release()
    content = guide(definition)
    digest = hashlib.sha256(content.encode()).hexdigest()
    release_version = RELEASE.rsplit("@", 1)[1]
    space_name = "funnelmetry-demo-" + release_version.replace(".", "-") + "-" + digest[:12]
    doc_name = "demo-commerce-analysis-" + release_version + "-" + digest[:12]
    if embedding_model != LEGACY_EMBEDDING_MODEL:
        # A new embedding model needs a separate index even when the guide is identical.
        model_digest = hashlib.sha256(embedding_model.encode()).hexdigest()[:10]
        space_name += "-emb-" + model_digest
    token = acquire_token(args.password_file, args.email)
    space = find_space(space_name, token)
    document = find_document(space_name, doc_name, token) if space else None
    if args.command == "check":
        print(json.dumps({"release_id":RELEASE,"kb_space":space_name,
                          "embedding_model":embedding_model,
                          "document_status":document.get("status") if document else "MISSING"}))
        return
    if args.command in ("list-old", "prune-old"):
        if not document or document.get("status") != "FINISHED":
            raise RuntimeError("current knowledge document must be indexed before pruning")
        spaces = api("/api/v1/knowledge/space/list", {}, token)
        old, retained = demo_space_retention(spaces, space_name, args.keep_latest)
        if args.command == "prune-old":
            for name in old:
                api("/api/v1/knowledge/space/delete", {"name": name}, token)
            remaining = {item["name"] for item in api("/api/v1/knowledge/space/list", {}, token)
                         if isinstance(item.get("name"), str)}
            if space_name not in remaining or any(name in remaining for name in old):
                raise RuntimeError("knowledge space cleanup did not converge")
        print(json.dumps({"release_id": RELEASE, "kb_space": space_name,
                          "old_spaces": old, "retained_spaces": retained,
                          "deleted": args.command == "prune-old"}))
        return
    if args.command == "publish":
        if not space:
            api("/api/v1/knowledge/space/add",{"name":space_name,"vector_type":"VectorStore",
                "domain_type":"Normal","owner":"funnelmetry",
                "desc":f"Derived demo metadata {digest} | embedding {embedding_model}",
                "index_methods":["VectorStore"]},token)
            space = find_space(space_name,token)
        if not space:
            raise RuntimeError("new knowledge space not visible")
        if not document:
            doc_id = api(f"/api/v1/knowledge/{space_name}/document/add",{
                "doc_name":doc_name,"doc_type":"TEXT","content":content},token)
            document = {"id":int(doc_id),"status":"TODO"}
        if document.get("status") not in ("RUNNING","FINISHED"):
            api(f"/api/v1/knowledge/{space_name}/document/sync",{
                "doc_ids":[document["id"]],"model_name":embedding_model},token)
        for _ in range(40):
            document = find_document(space_name,doc_name,token)
            if document and document.get("status")=="FINISHED":
                break
            if document and document.get("status") in ("FAILED","ERROR"):
                raise RuntimeError("knowledge indexing failed")
            time.sleep(2)
    if not document or document.get("status")!="FINISHED":
        raise RuntimeError("knowledge document not indexed")
    if args.command == "verify":
        result = api(f"/api/v1/knowledge/{space_name}/recall_test",{
            "question":"Funnelmetry synthetic demo semantic release, dataset_id join, observed paid revenue limitation",
            "recall_top_k":5,"recall_score_threshold":-100},token)
        if not result:
            raise RuntimeError("knowledge retrieval returned no chunks")
        content_found = RELEASE in json.dumps(result,ensure_ascii=False)
        if not content_found:
            raise RuntimeError("knowledge retrieval did not return expected release marker")
        sql_count = verify_golden_sql(token)
    print(json.dumps({"release_id":RELEASE,"kb_space":space_name,
                      "embedding_model":embedding_model,
                      "document_id":document["id"],"status":document["status"],
                      "retrieval":"PASS" if args.command=="verify" else "NOT_RUN",
                      "db_gpt_sql":f"{sql_count}/15 PASS" if args.command=="verify" else "NOT_RUN"}))

if __name__ == "__main__":
    main()
