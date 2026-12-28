"""
agent_runner.py
---------------
Web-adapted BD analysis logic for the COMIX deploy app.
Core logic is identical to agent.py — same enrichment fields, same prompt injection,
same .replace() pattern. Adapted to return structured data instead of printing,
and to stream Pass 2 via a generator rather than stdout.
"""
from __future__ import annotations

import io
import logging
import os
import re
import sys
from pathlib import Path
from typing import Generator

from dotenv import load_dotenv

load_dotenv(override=True)

logger = logging.getLogger(__name__)

BACKEND_DIR = Path(__file__).parent
sys.path.insert(0, str(BACKEND_DIR))

ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY", "")
OPENAI_API_KEY    = os.getenv("OPENAI_API_KEY", "")

MODELS = {
    "haiku":       ("anthropic", "claude-haiku-5-5",          0.0001,  0.0005),
    "sonnet":      ("anthropic", "claude-sonnet-4-6",         0.003,   0.015),
    "gpt-5.6-luna": ("openai",   "gpt-5.6-luna",              0.0002,  0.0012),
}


# ─── Data loading ─────────────────────────────────────────────────────────────

def load_data() -> tuple[dict, str]:
    """Load IQVIA/UPP/MOHAP from Supabase once at startup. Returns (dfs, market_context)."""
    from data_processing.loader     import load_all
    from data_processing.benchmarks import compute_market_benchmarks, format_market_context

    dfs = load_all()
    market_context = format_market_context(compute_market_benchmarks(dfs["iqvia"]))
    return dfs, market_context


# ─── Molecule lookup — identical field set to agent.py ───────────────────────

def lookup_molecule(molecule: str, dfs: dict) -> dict:
    from data_processing.iqvia  import get_iqvia_data
    from data_processing.upp    import get_upp_data
    from data_processing.mohap  import get_mohap_data

    mol_upper = molecule.upper()
    iqvia = get_iqvia_data(dfs["iqvia"], mol_upper)
    upp   = get_upp_data(dfs["upp"],     mol_upper)
    mohap = get_mohap_data(dfs["mohap"], mol_upper)

    result = {"molecule": molecule, "in_iqvia": iqvia is not None}

    if iqvia:
        result.update({
            "market_value_aed":     iqvia.get("total_value"),
            "value_cagr_pct":       iqvia.get("value_cagr"),
            "unit_cagr_pct":        iqvia.get("unit_cagr"),
            "num_competitors":      iqvia.get("num_competitors"),
            "market_leader":        iqvia.get("market_leader"),
            "leader_share_pct":     iqvia.get("market_leader_share"),
            "leader_product":       iqvia.get("market_leader_product"),
            "leader_share_change":  iqvia.get("leader_share_change"),
            "leader_value_cagr":    iqvia.get("leader_value_cagr"),
            "leader_units_cagr":    iqvia.get("leader_units_cagr"),
            "top3_company_share":   iqvia.get("top3_company_share"),
            "cagr_delta":           iqvia.get("cagr_delta"),
            "second_player":        iqvia.get("second_player"),
            "second_value_cagr":    iqvia.get("second_value_cagr"),
            "second_units_cagr":    iqvia.get("second_units_cagr"),
            "private_pct":          iqvia.get("private_pct"),
            "lpo_pct":              iqvia.get("lpo_pct"),
            "launch_year":          iqvia.get("launch_year"),
            "atc1_class":           iqvia.get("atc1"),
            "atc4_class":           iqvia.get("atc4"),
            "atc4_class_value_aed": iqvia.get("atc4_class_value"),
            "atc4_class_units":     iqvia.get("atc4_class_units"),
            "atc4_class_cagr":      iqvia.get("atc4_class_cagr"),
            "atc4_molecule_count":  iqvia.get("atc4_molecule_count"),
            "atc4_value_rank":      iqvia.get("atc4_value_rank"),
            "atc4_units_rank":      iqvia.get("atc4_units_rank"),
            "atc4_value_pct":       iqvia.get("atc4_value_pct"),
            "atc4_units_pct":       iqvia.get("atc4_units_pct"),
            "atc3_class":           iqvia.get("atc3"),
            "atc3_class_value_aed": iqvia.get("atc3_class_value"),
            "atc3_class_units":     iqvia.get("atc3_class_units"),
            "atc3_class_cagr":      iqvia.get("atc3_class_cagr"),
            "atc3_molecule_count":  iqvia.get("atc3_molecule_count"),
            "atc3_value_rank":      iqvia.get("atc3_value_rank"),
            "atc3_units_rank":      iqvia.get("atc3_units_rank"),
            "atc3_value_pct":       iqvia.get("atc3_value_pct"),
            "atc3_units_pct":       iqvia.get("atc3_units_pct"),
            "private_cagr":         iqvia.get("private_cagr"),
            "lpo_cagr":             iqvia.get("lpo_cagr"),
        })

    result["upp_manufacturers"]   = upp.get("num_manufacturers",   0) if upp   else 0
    result["mohap_manufacturers"] = mohap.get("num_manufacturers", 0) if mohap else 0
    result["uae_counts_source"]   = "text"
    # Prefer the registry's exact-molecule, company-group counts (registry_counts.py);
    # the text match above stays as the fallback for names the registry can't resolve.
    try:
        from registry_counts import counts as registry_counts
        reg = registry_counts(molecule)
    except Exception as e:  # noqa: BLE001
        logger.warning("registry counts unavailable for %s: %s", molecule, e)
        reg = None
    if reg is not None:
        result["mohap_manufacturers"], result["upp_manufacturers"] = reg
        result["uae_counts_source"] = "registry"
    return result


def _build_atc4_context(lookups: dict, df_iqvia) -> str:
    from data_processing.benchmarks import compute_atc4_benchmarks, format_atc4_context
    seen, blocks = set(), []
    for d in lookups.values():
        atc4 = d.get("atc4_class")
        if atc4 and atc4 not in seen:
            seen.add(atc4)
            b = compute_atc4_benchmarks(df_iqvia, atc4)
            if b:
                blocks.append(format_atc4_context(b))
    return "\n\n".join(blocks)


def format_enriched_data(companies: list, lookups: dict) -> str:
    """Identical format to agent.py — feeds directly into prompt_scoring.txt."""
    def _aed(v): return f"{v:,.0f} AED" if v is not None else "N/A"
    def _pct(v): return f"{v:.1f}%"     if v is not None else "N/A"

    lines = []
    for company in companies:
        lines.append(f"\n### {company['name']}")
        for mol in company.get("molecules", []):
            d = lookups.get(mol.lower(), {"molecule": mol, "in_iqvia": False})
            if d["in_iqvia"]:
                lines.append(
                    f"  {mol}:\n"
                    f"    market={_aed(d.get('market_value_aed'))}, value_cagr={_pct(d.get('value_cagr_pct'))}, "
                    f"competitors={d.get('num_competitors', 'N/A')}, launch={d.get('launch_year', 'N/A')}\n"
                    f"    private={_pct(d.get('private_pct'))}, private_cagr={_pct(d.get('private_cagr'))}, "
                    f"lpo={_pct(d.get('lpo_pct'))}, lpo_cagr={_pct(d.get('lpo_cagr'))}\n"
                    f"    leader_share={_pct(d.get('leader_share_pct'))}, leader_change={_pct(d.get('leader_share_change'))}, "
                    f"top3_share={_pct(d.get('top3_company_share'))}, cagr_delta={d.get('cagr_delta', 'N/A')}%\n"
                    f"    leader={d.get('market_leader', 'N/A')}, leader_value_cagr={_pct(d.get('leader_value_cagr'))}, "
                    f"leader_units_cagr={_pct(d.get('leader_units_cagr'))}\n"
                    f"    second_player={d.get('second_player', 'N/A')}, second_value_cagr={_pct(d.get('second_value_cagr'))}, "
                    f"second_units_cagr={_pct(d.get('second_units_cagr'))}\n"
                    f"    upp_mfrs={d.get('upp_manufacturers', 0)}, mohap_mfrs={d.get('mohap_manufacturers', 0)}\n"
                    f"    atc4={d.get('atc4_class', 'N/A')}, atc4_molecules={d.get('atc4_molecule_count', 'N/A')}, "
                    f"atc4_value_rank={d.get('atc4_value_rank', 'N/A')}, atc4_units_rank={d.get('atc4_units_rank', 'N/A')}, "
                    f"atc4_value_pct={d.get('atc4_value_pct', 'N/A')}%, atc4_units_pct={d.get('atc4_units_pct', 'N/A')}%\n"
                    f"    atc3={d.get('atc3_class', 'N/A')}, atc3_molecules={d.get('atc3_molecule_count', 'N/A')}, "
                    f"atc3_value_rank={d.get('atc3_value_rank', 'N/A')}, atc3_units_rank={d.get('atc3_units_rank', 'N/A')}, "
                    f"atc3_value_pct={d.get('atc3_value_pct', 'N/A')}%, atc3_units_pct={d.get('atc3_units_pct', 'N/A')}%"
                )
            else:
                lines.append(f"  {mol}: NOT IN UAE DATA")
    return "\n".join(lines)


# ─── Phase 1: Extract + Enrich ───────────────────────────────────────────────

Files = list[tuple[bytes, str]]   # uploaded files as (bytes, filename); several are read as one catalogue


def extract_and_enrich(files: Files, company_name: str, dfs: dict) -> dict:
    """Extract molecules from the uploaded files and enrich with market data."""
    for kind, data in extract_and_enrich_steps(files, company_name, dfs):
        if kind == "result":
            return data
    raise RuntimeError("extraction produced no result")


def read_and_enrich(files: Files, company_name: str, dfs: dict) -> dict:
    """Claude reads the catalogue (ai_extract_and_enrich_steps); if that fails, keyword matching — except when
    every file is an image, which has no text to match, so the failure is raised."""
    from catalogue_ai import is_image
    try:
        for kind, data in ai_extract_and_enrich_steps(files, company_name, dfs):
            if kind == "result":
                return data
        raise RuntimeError("extraction produced no result")
    except Exception as e:
        reason = str(e) or type(e).__name__
        if all(is_image(name) for _, name in files):
            raise RuntimeError(f"Couldn't read the image: {reason}") from e
        print(f"AI catalogue reading failed, using keyword matching: {reason}")
        result = extract_and_enrich(files, company_name, dfs)
        result["extraction"] = {"method": "keyword", "reason": reason}
        return result


def extract_and_enrich_steps(files: Files, company_name: str, dfs: dict):
    """extract_and_enrich as steps, for progress: ("molecule", name) after each molecule is enriched, then ("result", dict)."""
    from data_processing.molecule_normalizer import smart_molecule_search

    from catalogue_ai import is_image
    text = "\n\n".join(_extract_text(b, name) for b, name in files if not is_image(name))
    known_molecules = set(dfs["iqvia"]["Molecule Combination"].dropna().unique())
    found_molecules, contexts = smart_molecule_search(text, known_molecules)

    lookups = {}
    for mol in found_molecules:
        lookups[mol.lower()] = lookup_molecule(mol, dfs)
        yield "molecule", mol
    atc4_context = _build_atc4_context(lookups, dfs["iqvia"])
    companies = [{"name": company_name, "molecules": found_molecules}]
    enriched_data = format_enriched_data(companies, lookups)

    yield "result", _build_response(companies, lookups, enriched_data, atc4_context, contexts)


def ai_extract_and_enrich_steps(files: Files, company_name: str, dfs: dict):
    """extract_and_enrich_steps with Claude reading the catalogue (catalogue_ai) instead of keyword matching:
    ("pages", info), ("molecule", name) per new product, then ("result", dict). Each card gets `catalogue`
    (products with form, strengths vs the UAE, countries, approved/submitted, pages) and `registry_name`
    (ingredients as written, for the registry check). Raises on failure, so the caller can fall back."""
    import re
    from catalogue_ai import MODEL, read_catalogue, merge_products, uae_strengths, compare_strengths
    from data_processing.molecule_normalizer import strip_salt_forms

    raw, seen, info, dropped = [], set(), {}, 0
    for kind, data in read_catalogue(files, company_name):
        if kind == "pages":
            info = data
            yield "pages", data
        elif kind == "products":
            raw += data
            for p in data:
                key = " + ".join(sorted(i.upper() for i in p["ingredients"]))
                if key not in seen:
                    seen.add(key)
                    yield "molecule", " + ".join(p["ingredients"])
        else:
            dropped = data["dropped"]
    products = merge_products(raw)
    if not products:
        raise RuntimeError("the AI found no products in the catalogue")

    # Ingredients → IQVIA molecule name (order-free), via salt stripping, else the registry's INN.
    known = {" + ".join(sorted(p.strip() for p in m.split("+"))): m
             for m in dfs["iqvia"]["Molecule Combination"].dropna().unique()}
    clean = lambda i: re.sub(r"\s+base$", "", i.strip(), flags=re.IGNORECASE)
    inns: dict[str, str] = {}
    try:
        from supabase_client import get_client
        names = sorted({clean(i) for p in products for i in p["ingredients"]})
        for r in get_client().rpc("registry_resolve_inns", {"p_names": names}).execute().data or []:
            if r.get("inn"):
                inns[r["name"].lower()] = r["inn"].upper()
    except Exception:
        pass

    by_molecule: dict[str, dict] = {}
    for p in products:
        parts = [clean(i) for i in p["ingredients"]]
        salt_free = " + ".join(sorted(strip_salt_forms(x) for x in parts))
        iqvia = known.get(salt_free)
        if not iqvia and all(x.lower() in inns for x in parts):
            iqvia = known.get(" + ".join(sorted(inns[x.lower()] for x in parts)))
        name = iqvia or salt_free
        entry = by_molecule.setdefault(name, {"registry_name": " + ".join(parts), "iqvia": iqvia, "products": []})
        entry["products"].append(p)

    lookups, contexts = {}, {}
    for name, entry in by_molecule.items():
        lookups[name.lower()] = lookup_molecule(name, dfs)
        contexts[name] = entry["products"][0].get("source", "")
    atc4_context = _build_atc4_context(lookups, dfs["iqvia"])
    companies = [{"name": company_name, "molecules": list(by_molecule)}]
    result = _build_response(companies, lookups, format_enriched_data(companies, lookups), atc4_context, contexts)

    rank = {"approved": 0, "submitted": 1, "unknown": 2}
    for card in result["molecules"]:
        entry = by_molecule.get(card["molecule"])
        if not entry:
            continue
        uae = uae_strengths(dfs["iqvia"], entry["iqvia"]) if entry["iqvia"] else {}
        items = [{"brand": p.get("brand") or "", "dosage_form": p.get("dosage_form") or "",
                  "strengths": p.get("strengths") or [], "countries": p.get("countries") or [],
                  "status": p.get("status") or "unknown", "expected_date": p.get("expected_date") or "",
                  "pages": p.get("pages") or [], "from_image": bool(p.get("from_image"))}
                 for p in entry["products"]]
        items, other_forms = compare_strengths(uae, items)
        card["registry_name"] = entry["registry_name"]
        card["catalogue"] = {
            "status": min((i["status"] for i in items), key=lambda s: rank.get(s, 2)),
            "products": items,
            "other_forms": other_forms,
        }
    result["extraction"] = {"method": "ai", "model": MODEL, "pages": info.get("pages"),
                            "image_pages": info.get("image_pages"), "products": len(products), "dropped": dropped}
    yield "result", result


def refresh_catalogue(items: list[dict], dfs: dict) -> list[dict]:
    """Redo the strengths-vs-UAE comparison of saved catalogue cards ([{molecule, catalogue}]) with the current rules,
    e.g. for runs saved before strengths were compared form by form. Only the supplier's own strengths are kept as
    input (offered, or every strength on old runs)."""
    from catalogue_ai import uae_strengths, compare_strengths
    df = dfs["iqvia"]
    known = set(df["Molecule Combination"].dropna().unique())
    out = []
    for it in items:
        cat = dict(it.get("catalogue") or {})
        products = [{**p, "strengths": [x["label"] for x in p.get("strengths") or [] if x.get("offered", True)]}
                    for p in cat.get("products") or []]
        molecule = it.get("molecule") or ""
        uae = uae_strengths(df, molecule) if molecule in known else {}
        cat["products"], cat["other_forms"] = compare_strengths(uae, products)
        cat.pop("uae_only", None)
        out.append({"molecule": molecule, "catalogue": cat})
    return out


def enrich_molecules(molecules: list[str], company_name: str, dfs: dict) -> dict:
    """Enrich a manually selected list of molecules (craft / single molecule modes)."""
    df_upper = dfs["iqvia"]["Molecule Combination"].str.upper()
    found = [m for m in molecules if m.upper() in df_upper.values]

    lookups = {mol.lower(): lookup_molecule(mol, dfs) for mol in found}
    atc4_context = _build_atc4_context(lookups, dfs["iqvia"])
    companies = [{"name": company_name, "molecules": found}]
    enriched_data = format_enriched_data(companies, lookups)

    return _build_response(companies, lookups, enriched_data, atc4_context, {})


def _build_response(companies, lookups, enriched_data, atc4_context, contexts) -> dict:
    molecules_data = []
    molecules_by_atc1: dict[str, list[str]] = {}
    molecule_metrics: dict[str, dict] = {}

    for _, d in lookups.items():
        mol_name = d["molecule"]
        card: dict = {"molecule": mol_name, "in_iqvia": d["in_iqvia"], "context": contexts.get(mol_name, "")}

        if d["in_iqvia"]:
            card.update({
                "market_value_aed":   d.get("market_value_aed"),
                "value_cagr_pct":     d.get("value_cagr_pct"),
                "unit_cagr_pct":      d.get("unit_cagr_pct"),
                "num_competitors":    d.get("num_competitors"),
                "market_leader":      d.get("market_leader"),
                "leader_share_pct":   d.get("leader_share_pct"),
                "leader_product":     d.get("leader_product"),
                "leader_share_change":d.get("leader_share_change"),
                "second_player":      d.get("second_player"),
                "private_pct":        d.get("private_pct"),
                "lpo_pct":            d.get("lpo_pct"),
                "launch_year":        d.get("launch_year"),
                "atc1_class":         d.get("atc1_class"),
                "atc3_class":         d.get("atc3_class"),
                "atc4_class":         d.get("atc4_class"),
                "cagr_delta":         d.get("cagr_delta"),
                "top3_company_share": d.get("top3_company_share"),
                "upp_manufacturers":  d.get("upp_manufacturers", 0),
                "mohap_manufacturers":d.get("mohap_manufacturers", 0),
                "atc4_class_value_aed": d.get("atc4_class_value_aed"),
                "atc4_class_cagr":      d.get("atc4_class_cagr"),
                "atc4_molecule_count":  d.get("atc4_molecule_count"),
                "atc4_value_rank":      d.get("atc4_value_rank"),
                "atc4_value_pct":       d.get("atc4_value_pct"),
                "atc3_class_value_aed": d.get("atc3_class_value_aed"),
                "atc3_class_cagr":      d.get("atc3_class_cagr"),
                "atc3_molecule_count":  d.get("atc3_molecule_count"),
                "atc3_value_rank":      d.get("atc3_value_rank"),
                "atc3_value_pct":       d.get("atc3_value_pct"),
            })
            atc1 = d.get("atc1_class") or "Unknown"
            molecules_by_atc1.setdefault(atc1, []).append(mol_name)
            molecule_metrics[mol_name] = {
                "value":              d.get("market_value_aed") or 0,
                "cagr":               d.get("value_cagr_pct"),
                "num_manufacturers":  d.get("num_competitors") or 0,
                "upp_manufacturers":  d.get("upp_manufacturers", 0),
                "mohap_manufacturers":d.get("mohap_manufacturers", 0),
                "private_pct":        d.get("private_pct"),
                "lpo_pct":            d.get("lpo_pct"),
            }

        molecules_data.append(card)

    return {
        "companies":        companies,
        "molecules":        molecules_data,
        "molecules_by_atc1":molecules_by_atc1,
        "molecule_metrics": molecule_metrics,
        "enriched_data":    enriched_data,
        "atc4_context":     atc4_context,
        "stats": {
            "total":          len(lookups),
            "matched_iqvia":  sum(1 for d in lookups.values() if d["in_iqvia"]),
        },
    }


def _extract_text(content: bytes, filename: str) -> str:
    """Extract searchable document text with AnyDoc as the primary parser.

    AnyDoc gives us a consistent Markdown representation for supported office
    documents and PDFs.  The legacy parsers remain deliberately available as
    fallbacks so a missing/incompatible AnyDoc wheel, an unsupported format, or
    a malformed upload does not break catalogue analysis.
    """
    suffix = Path(filename).suffix.lower()

    # Plain text (the "Paste text" option sends the pasted text as a .txt file)
    if suffix in (".txt", ".md"):
        return content.decode("utf-8", errors="replace")

    # AnyDoc handles PDF, CSV, Excel, and the other common office formats. CSV
    # is the one supported format that cannot be identified from file bytes, so
    # pass its extension explicitly. For all other formats content detection
    # is more reliable than trusting the uploaded filename.
    anydoc_text = _extract_with_anydoc(content, suffix)
    if anydoc_text:
        return anydoc_text

    if suffix in (".csv", ".xlsx", ".xls"):
        import pandas as pd
        buf = io.BytesIO(content)
        df = pd.read_csv(buf) if suffix == ".csv" else pd.read_excel(buf)
        return " ".join(
            df[col].dropna().astype(str).str.cat(sep=" ")
            for col in df.columns if df[col].dtype == object
        )
    text = ""
    try:
        import PyPDF2
        reader = PyPDF2.PdfReader(io.BytesIO(content))
        for page in reader.pages:
            t = page.extract_text()
            if t:
                text += t + " "
    except Exception:
        text = ""

    # PyPDF2 can complete without raising while still returning no usable
    # text (common with unusual font encodings), so try pdfplumber in that
    # case as well as when PyPDF2 fails outright.
    if not text.strip():
        try:
            import pdfplumber
            with pdfplumber.open(io.BytesIO(content)) as pdf:
                for page in pdf.pages:
                    t = page.extract_text()
                    if t:
                        text += t + " "
        except Exception:
            pass
    return text


def _extract_with_anydoc(content: bytes, suffix: str) -> str:
    """Return AnyDoc's Markdown output, or an empty string when unavailable.

    The import is intentionally lazy: the backend can still start when an
    older environment has not installed AnyDoc yet, and the caller can then
    use the existing PyPDF2/pdfplumber or pandas fallback paths.
    """
    supported_suffixes = {
        ".csv", ".doc", ".docm", ".docx", ".epub", ".ods", ".odp", ".odt",
        ".pdf", ".pot", ".ppt", ".pptm", ".pptx", ".pps", ".ppsm", ".ppsx",
        ".rtf", ".xls", ".xlsb", ".xlsm", ".xlsx",
    }
    if suffix not in supported_suffixes:
        return ""

    try:
        import anydoc

        format_hint = "csv" if suffix == ".csv" else None
        text = anydoc.to_markdown_bytes(content, format_hint)
        return text if isinstance(text, str) and text.strip() else ""
    except Exception:
        # AnyDoc exposes format-specific exceptions, but keeping this boundary
        # broad is intentional: the legacy extractors must handle corrupt,
        # encrypted, or unsupported uploads without surfacing parser details
        # to the request handler.
        return ""


# ─── Phase 2: Scoring stream ─────────────────────────────────────────────────

def score_stream(
    source_name: str,
    companies: list,
    enriched_data: str,
    model_name: str,
    market_context: str,
    atc4_context: str,
    prompts_dir: Path,
) -> Generator[str, None, None]:
    """
    Generator that yields Pass 2 text chunks.
    Uses prompt_scoring.txt unchanged — same .replace() injection as agent.py.
    """
    template = (prompts_dir / "prompt_scoring.txt").read_text(encoding="utf-8")
    companies_summary = "\n".join(
        f"- {c['name']}: {', '.join(c.get('molecules', []))}"
        for c in companies
    )
    prompt = (
        template
        .replace("{country}",           source_name)
        .replace("{companies_summary}", companies_summary)
        .replace("{enriched_data}",     enriched_data)
        .replace("{market_context}",    market_context)
        .replace("{atc4_context}",      atc4_context)
    )

    provider, model_id, _, _ = MODELS.get(model_name, MODELS["gpt-5.6-luna"])

    if provider == "anthropic":
        import anthropic
        client = anthropic.Anthropic(api_key=ANTHROPIC_API_KEY)
        with client.messages.stream(
            model=model_id, max_tokens=8096,
            messages=[{"role": "user", "content": prompt}],
        ) as s:
            for text in s.text_stream:
                yield text
    else:
        from openai import OpenAI
        client = OpenAI(api_key=OPENAI_API_KEY)
        stream = client.chat.completions.create(
            model=model_id, max_completion_tokens=8096, stream=True,
            messages=[{"role": "user", "content": prompt}],
        )
        for chunk in stream:
            if chunk.choices and chunk.choices[0].delta.content:
                yield chunk.choices[0].delta.content


# ─── Yearly trend for molecule dashboard ─────────────────────────────────────

def _series_cagr(values: dict) -> tuple:
    """CAGR anchored at the first non-zero year. Returns (cagr_pct, anchor_year)."""
    years = sorted(values)
    end_year = years[-1]
    end_val = values[end_year]
    if end_val <= 0:
        return None, None
    for year in years[:-1]:
        if values[year] > 0:
            n = end_year - year
            return round(((end_val / values[year]) ** (1 / n) - 1) * 100, 1), year
    return None, None


def _clean_strength(s: str) -> str:
    s = str(s).strip()
    return s.lstrip("0") or s


def _clean_nfc3(s: str) -> str:
    # 'ABC ORAL S ORD FILM-COATED TABS' → 'ORAL S ORD FILM-COATED TABS'
    parts = str(s).strip().split(" ", 1)
    return parts[1].title() if len(parts) == 2 else str(s).title()


def _launch_ym(v) -> tuple | None:
    """IQVIA Launch Date (YYYYMM, maybe a float) → (year, month)."""
    digits = re.sub(r"\D", "", str(v).split(".")[0])
    if len(digits) < 6:
        return None
    year, month = int(digits[:4]), int(digits[4:6])
    return (year, month) if 1900 < year < 2100 and 1 <= month <= 12 else None


# IQVIA cuts manufacturer names at ~18 characters ("TABUK PHARMACEUTI.").
_TRUNCATED = [(re.compile(r"\bPHARMAC\w*\.$"), "PHARMACEUTICALS"), (re.compile(r"\bLAB\w*\.$"), "LABORATORIES"),
              (re.compile(r"\bINDUST\w*\.$"), "INDUSTRIES"), (re.compile(r"\bINTERN\w*\.$"), "INTERNATIONAL")]


def _untruncate(name: str) -> str:
    for pattern, full in _TRUNCATED:
        name = pattern.sub(full, name)
    return name.rstrip(".")


def _molecule_profile(df, years: list, num_molecules: int) -> dict:
    """Search-page header: leading brand, first launch, first generic, and the market headline
    (value, units, CAGRs, private/LPO split) for the whole molecule, unfiltered.

    Leading brand = the product with the highest end-year value. First launch = the earliest
    Launch Date; its MIDAS Corporation is the originator. First generic = the earliest launch by
    another corporation."""
    end = years[-1]
    corp_col = "MIDAS Corporation" if "MIDAS Corporation" in df.columns else "Corporation"

    def company(rows) -> dict:
        mfr = rows["Manufacturer"].mode()
        corp = rows[corp_col].mode() if corp_col in rows.columns else []
        return {"manufacturer": _untruncate(str(mfr.iloc[0])).title() if len(mfr) else None,
                "corporation": str(corp.iloc[0]).rstrip("*").strip().title() if len(corp) else None}

    by_product = df.groupby("Product")[f"{end} LC Value"].sum().sort_values(ascending=False)
    leading = None
    if len(by_product) and by_product.iloc[0] > 0:
        name = by_product.index[0]
        total = float(by_product.sum())
        leading = {"product": str(name).title(), **company(df[df["Product"] == name]),
                   "share_pct": round(float(by_product.iloc[0]) / total * 100, 1) if total > 0 else None}

    first_launch = first_generic = None
    if "Launch Date" in df.columns:
        launches = []
        for product, rows in df.groupby("Product"):
            dates = [d for d in (_launch_ym(v) for v in rows["Launch Date"]) if d]
            if dates:
                launches.append((min(dates), product, rows))
        launches.sort(key=lambda t: t[0])
        if launches:
            (y, m), product, rows = launches[0]
            first_launch = {"product": str(product).title(), "date": f"{m:02d}/{y}", **company(rows)}
            originator = first_launch["corporation"]
            for (y, m), product, rows in launches[1:]:
                c = company(rows)
                if c["corporation"] != originator:
                    first_generic = {"product": str(product).title(), "date": f"{m:02d}/{y}", **c}
                    break

    def totals(frame, suffix):
        return {y: float(frame[f"{y} {suffix}"].sum()) / num_molecules for y in years}

    private = df[df["Market"].str.contains("PRIVATE", na=False)]
    # Same count as num_competitors elsewhere (every IQVIA manufacturer), plus those still selling.
    by_mfr = df.groupby("Manufacturer")[f"{end} LC Value"].sum()
    market = {"end_year": end, "competitors": int(by_mfr.size), "competitors_selling": int((by_mfr > 0).sum())}
    for key, suffix in [("value", "LC Value"), ("units", "Units")]:
        series = totals(df, suffix)
        cagr, since = _series_cagr(series)
        market[key] = round(series[end], 0)
        market[f"{key}_cagr"] = cagr
        market[f"{key}_cagr_since"] = since
        priv = totals(private, suffix)[end]
        market[f"private_{key}_pct"] = round(priv / series[end] * 100, 1) if series[end] > 0 else None

    originator = first_launch["corporation"] if first_launch else None
    return {"leading_brand": leading, "first_launch": first_launch, "first_generic": first_generic,
            "market": market, "competition": _competition(df, years, num_molecules, originator, corp_col)}


def molecule_products(df_iqvia, df_mohap, molecule: str, top: int = 3) -> dict:
    """Molecule drawer → "Originator & top sellers": the originator's products and those of the
    top `top` manufacturers by end-year value, pack by pack (strength, form, pack, retail price,
    CIF, launch, end-year value / units, private share, value CAGR), each product with its MOHAP
    entries (public price, agent) matched on trade name. Values / units ÷ num_molecules."""
    df = df_iqvia[df_iqvia["Molecule Combination"].str.upper() == molecule.upper()].copy()
    if df.empty:
        return {"found": False, "companies": []}
    num_molecules = len(molecule.split(" + ")) if " + " in molecule else 1
    all_years = sorted(int(c.split()[0]) for c in df.columns if c.endswith("LC Value"))
    years = all_years[:-1]
    start, end = years[0], years[-1]
    corp_col = "MIDAS Corporation" if "MIDAS Corporation" in df.columns else "Corporation"
    private_mask = df["Market"].str.contains("PRIVATE", na=False)
    df["_private"] = private_mask

    def corp_of(rows):
        c = rows[corp_col].mode() if corp_col in rows.columns else []
        return str(c.iloc[0]).rstrip("*").strip().title() if len(c) else None

    # Originator = corporation of the earliest launch (same rule as the search-page header).
    originator = None
    if "Launch Date" in df.columns:
        dated = [(d, rows) for _, rows in df.groupby("Product")
                 for d in [min([x for x in (_launch_ym(v) for v in rows["Launch Date"]) if x] or [None],
                               key=lambda t: t or (9999, 99))] if d]
        if dated:
            originator = corp_of(min(dated, key=lambda t: t[0])[1])

    end_col = f"{end} LC Value"
    by_mfr = df.groupby("Manufacturer")[end_col].sum().sort_values(ascending=False)
    total_value = float(by_mfr.sum())
    ranked = list(by_mfr.index)
    chosen = [m for m in ranked[:top] if by_mfr[m] > 0]
    orig_mfrs = [m for m in ranked if originator and corp_of(df[df["Manufacturer"] == m]) == originator]
    for m in orig_mfrs:
        if m not in chosen:
            chosen.append(m)

    # MOHAP is searched by trade name across the whole list, not by ingredient, so lumped IQVIA
    # names ("IRON FERRIC" → Ferinject) still find their entries.
    mohap_rows = df_mohap if df_mohap is not None and "Trade Name" in df_mohap.columns else None

    def norm(s) -> str:
        return re.sub(r"[^A-Z0-9]", "", str(s).upper())

    def mohap_for(product: str, manufacturer: str) -> dict:
        if mohap_rows is None or mohap_rows.empty or "Trade Name" not in mohap_rows.columns:
            return {"agents": [], "packs": []}
        # Same product only: the trade name, then a strength or nothing ("EXFORGE 5MG/160MG" yes,
        # "EXFORGE HCT …" no). Symbols such as ™ / ® are ignored.
        base = re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 ./]", " ", str(product).upper())).strip()

        def same(trade) -> bool:
            t = re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 ./]", " ", str(trade).upper())).strip()
            if not base or not t.startswith(base):
                return False
            rest = t[len(base):]
            return rest == "" or (rest.startswith(" ") and (rest.strip() == "" or rest.strip()[0].isdigit()))

        hits = mohap_rows[mohap_rows["Trade Name"].map(same)]
        # A product named after the molecule ("ESTRADIOL") is a generic name many companies use:
        # keep only this company's entries.
        if base and norm(base) in norm(molecule) and "Company" in hits.columns:
            word = norm(str(manufacturer).split()[0]) if str(manufacturer).split() else ""
            hits = hits[hits["Company"].map(lambda c: bool(word) and word in norm(c))]
        packs, seen = [], set()
        for _, r in hits.iterrows():
            def txt(col):
                v = r.get(col)
                v = "" if v is None else re.sub(r"\s+", " ", str(v)).strip()
                return "" if v.upper() in ("NAN", "NONE") else v
            try:
                price = float(r.get("Public Price (AED)"))
                price = None if price != price or price <= 0 else round(price, 2)  # 0 = no price (OTC)
            except (TypeError, ValueError):
                price = None
            p = {"name": txt("Trade Name"), "strength": txt("Strength"), "form": txt("Form"),
                 "pack": txt("Pack Size"), "price": price, "agent": txt("Agent"), "company": txt("Company")}
            k = (p["name"], p["strength"], p["form"], p["pack"])
            if k not in seen:
                seen.add(k)
                packs.append(p)
        packs.sort(key=lambda p: (p["strength"], p["form"], p["pack"]))
        return {"agents": sorted({p["agent"] for p in packs if p["agent"]}), "packs": packs}

    def num(v):
        try:
            f = float(v)
            return None if f != f else f
        except (TypeError, ValueError):
            return None

    companies = []
    for mfr in chosen:
        g = df[df["Manufacturer"] == mfr]
        value = float(g[end_col].sum()) / num_molecules
        products = []
        for product, pg in g.groupby("Product"):
            packs = []
            # One row per pack. A combination pack is repeated once per ingredient (each row with
            # that ingredient's strength and the full sales), so its strengths are joined and its
            # sums divided by num_molecules.
            group_cols = [c for c in ("Pack", "NFC3") if c in pg.columns]
            for keys, kg in pg.groupby(group_cols, dropna=False):
                keys = keys if isinstance(keys, tuple) else (keys,)
                k = dict(zip(group_cols, keys))
                series = {y: float(kg[f"{y} LC Value"].sum()) / num_molecules for y in years}
                v_end = series[end]
                priv = float(kg.loc[kg["_private"], end_col].sum()) / num_molecules
                cagr, since = _series_cagr(series)
                retail = num(kg["Retail Price"].max()) if "Retail Price" in kg.columns else None
                dates = [d for d in (_launch_ym(x) for x in kg["Launch Date"]) if d] if "Launch Date" in kg.columns else []
                launch = min(dates) if dates else None
                packs.append({
                    "pack": str(k.get("Pack", "") or "").strip(),
                    "strength": " / ".join(dict.fromkeys(
                        _clean_strength(x) for x in kg["Strength"].dropna() if str(x).strip()))
                        if "Strength" in kg.columns and num_molecules == 1 else "",
                    "form": _clean_nfc3(k.get("NFC3", "")) if k.get("NFC3") is not None else "",
                    "retail_price": round(retail, 2) if retail else None,
                    "cif_price": round(retail / 1.4 * 0.4, 2) if retail else None,
                    "launch": f"{launch[1]:02d}/{launch[0]}" if launch else None,
                    "value": round(v_end, 0),
                    "units": round(float(kg[f"{end} Units"].sum()) / num_molecules, 0),
                    "private_pct": round(priv / v_end * 100, 0) if v_end > 0 else None,
                    "value_cagr": cagr if since == start else None,
                    "markets": sorted({str(x).title() for x in kg["Market"].dropna()}),
                })
            packs.sort(key=lambda p: -p["value"])
            pv = sum(p["value"] for p in packs)
            products.append({"product": str(product).title(), "value": pv,
                             "share_of_company_pct": round(pv / value * 100, 1) if value > 0 else None,
                             "packs": packs, "mohap": mohap_for(str(product), str(mfr))})
        products.sort(key=lambda p: -p["value"])
        corp = corp_of(g)
        companies.append({
            "manufacturer": _untruncate(str(mfr)).title(),
            "corporation": corp,
            "originator": bool(originator) and corp == originator,
            "rank": ranked.index(mfr) + 1,
            "value": round(value, 0),
            "share_pct": round(float(by_mfr[mfr]) / total_value * 100, 1) if total_value > 0 else None,
            "products": products,
        })
    companies.sort(key=lambda c: (not c["originator"], c["rank"]))
    return {"found": True, "end_year": end, "originator": originator, "companies": companies}


def _competition(df, years: list, num_molecules: int, originator: str | None, corp_col: str) -> dict:
    """Competition panel: one row per manufacturer (share of end-year value, CAGR, private share, main
    product, first launch, originator or generic), HHI, top-3 / generic shares and exits (sold in the
    first year, nothing in the end year)."""
    start, end = years[0], years[-1]
    rows = []
    for mfr, g in df.groupby("Manufacturer"):
        series = {y: float(g[f"{y} LC Value"].sum()) / num_molecules for y in years}
        by_product = g.groupby("Product")[[f"{end} LC Value", f"{start} LC Value"]].sum()
        main = by_product.sort_values([f"{end} LC Value", f"{start} LC Value"], ascending=False).index[0]
        dates = [d for d in (_launch_ym(v) for v in g["Launch Date"])] if "Launch Date" in g.columns else []
        dates = [d for d in dates if d]
        launch = min(dates) if dates else None
        corp = g[corp_col].mode()
        corp = str(corp.iloc[0]).rstrip("*").strip().title() if len(corp) else None
        private = float(g.loc[g["Market"].str.contains("PRIVATE", na=False), f"{end} LC Value"].sum()) / num_molecules
        cagr, since = _series_cagr(series)
        rows.append({
            "manufacturer": _untruncate(str(mfr)).title(),
            "product": str(main).title(),
            "originator": bool(originator) and corp == originator,
            "launch": f"{launch[1]:02d}/{launch[0]}" if launch else None,
            "new": bool(launch) and launch[0] >= end - 1,
            "value": round(series[end], 0),
            "start_value": round(series[start], 0),
            "units": round(float(g[f"{end} Units"].sum()) / num_molecules, 0),
            "cagr": cagr if since == start else None,     # only over the full window
            "private_pct": round(private / series[end] * 100, 0) if series[end] > 0 else None,
        })
    total = sum(r["value"] for r in rows)
    for r in rows:
        r["share_pct"] = round(r["value"] / total * 100, 2) if total > 0 else 0.0
    rows.sort(key=lambda r: (-r["value"], -r["start_value"]))
    selling = [r for r in rows if r["value"] > 0]
    generics = [r for r in rows if not r["originator"]]
    shares = [r["share_pct"] for r in selling]
    cum, to80 = 0.0, None
    for i, sh in enumerate(shares, start=1):
        cum += sh
        if to80 is None and cum >= 80:
            to80 = i
    return {
        "end_year": end, "start_year": start,
        "manufacturers": selling,
        "hhi": round(sum(sh ** 2 for sh in shares)) if shares else None,
        "top3_pct": round(sum(shares[:3]), 1) if shares else None,
        "generic_pct": round(sum(r["share_pct"] for r in selling if not r["originator"]), 1) if originator else None,
        "generics_selling": sum(1 for r in selling if not r["originator"]),
        "generics_ever": len(generics),
        "to_80_pct": to80,
        "exits": [{"manufacturer": r["manufacturer"], "product": r["product"], "last_value": r["start_value"]}
                  for r in rows if r["value"] <= 0 and r["start_value"] > 0],
    }


def get_molecule_slices(molecule: str, df_iqvia, nfc3: str | None = None, strength: str | None = None) -> dict:
    """
    Slice cube for the unified market-breakdown chart.

    competitor: manufacturer stack (top 4 + Other) per market (total/private/lpo)
                per metric (value/units) — market filter applies only here.
    dims:       channel / product / strength / nfc3 stacks, total market only.
    nfc3 / strength: optional filters (cleaned names, as in `options`) applied to every lens.
    profile:    the search-page header, always for the whole molecule.

    Each series carries full-year values plus the trailing partial year
    separately (years[-2] rule). All sums divided by num_molecules.
    """
    df = df_iqvia[df_iqvia["Molecule Combination"].str.upper() == molecule.upper()].copy()
    if df.empty:
        return {"found": False}

    num_molecules = len(molecule.split(" + ")) if " + " in molecule else 1
    all_years = sorted(int(c.split()[0]) for c in df.columns if c.endswith("LC Value"))
    years = all_years[:-1]
    partial_year = all_years[-1]
    metrics = {"value": "LC Value", "units": "Units"}
    end_col = f"{years[-1]} LC Value"

    profile = _molecule_profile(df, years, num_molecules)

    # Filter options, biggest first; strengths narrowed to the chosen form.
    has_nfc3, has_strength = "NFC3" in df.columns, "Strength" in df.columns
    if has_nfc3:
        df["_nfc3"] = df["NFC3"].apply(_clean_nfc3)
    if has_strength:
        df["_strength"] = df["Strength"].apply(_clean_strength)

    def ranked(frame, col):
        g = frame.groupby(col)[end_col].sum().sort_values(ascending=False)
        return [str(k) for k in g.index]

    options = {"nfc3": ranked(df, "_nfc3") if has_nfc3 else []}
    if has_nfc3 and nfc3:
        df = df[df["_nfc3"] == nfc3]
    options["strength"] = ranked(df, "_strength") if has_strength else []
    if has_strength and strength:
        df = df[df["_strength"] == strength]

    def stack(frame, group_col, suffix, rename=None):
        """All series over full years, sorted by end-year value; partial year
        separate. The frontend derives the chart's top-N + Other view and shows
        the full list in the detail table."""
        cols = [f"{y} {suffix}" for y in years + [partial_year] if f"{y} {suffix}" in frame.columns]
        g = frame.groupby(group_col)[cols].sum() / num_molecules
        end_col = f"{years[-1]} {suffix}"
        g = g[g.sum(axis=1) > 0].sort_values(end_col, ascending=False)
        return [
            {
                "name": rename(name) if rename else str(name).strip(),
                "values": [round(float(row.get(f"{y} {suffix}", 0.0)), 0) for y in years],
                "partial": round(float(row.get(f"{partial_year} {suffix}", 0.0)), 0),
            }
            for name, row in g.iterrows()
        ]

    competitor = {}
    for market_key, market_df in [
        ("total", df),
        ("private", df[df["Market"].str.contains("PRIVATE", na=False)]),
        ("lpo", df[df["Market"].str.contains("LPO", na=False)]),
    ]:
        competitor[market_key] = {
            metric: stack(market_df, "Manufacturer", suffix)
            for metric, suffix in metrics.items()
        }

    df_channel = df.copy()
    df_channel["_channel"] = df_channel["Market"].apply(
        lambda v: "Private" if "PRIVATE" in str(v) else "LPO / government"
    )
    dims = {"channel": {
        metric: stack(df_channel, "_channel", suffix)
        for metric, suffix in metrics.items()
    }}
    for dim, col, rename in [
        ("product", "Product", None),
        ("strength", "Strength", _clean_strength),
        ("nfc3", "NFC3", _clean_nfc3),
    ]:
        if col in df.columns:
            dims[dim] = {
                metric: stack(df, col, suffix, rename=rename)
                for metric, suffix in metrics.items()
            }

    return {
        "found": True,
        "molecule": molecule.upper(),
        "years": years,
        "partial_year": partial_year,
        "competitor": competitor,
        "dims": dims,
        "filters": {"nfc3": nfc3 or None, "strength": strength or None},
        "options": options,
        "profile": profile,
    }


def get_molecule_lineage(molecule: str, df_iqvia) -> dict:
    """
    ATC1→ATC4 drill-down for the class-position cascade: per level, the class
    value, CAGR, molecule count, this molecule's rank and share, and how much
    of the level the next level represents (child_share_pct).

    Class sums are raw (no combination divisor) so rank/share compare like
    with like; the molecule's own headline value elsewhere uses the divisor.
    """
    mol_upper = molecule.upper()
    mol_df = df_iqvia[df_iqvia["Molecule Combination"].str.upper() == mol_upper]
    if mol_df.empty:
        return {"found": False}

    all_years = sorted(int(c.split()[0]) for c in df_iqvia.columns if c.endswith("LC Value"))
    years = all_years[:-1]
    end_year = years[-1]
    end_col = f"{end_year} LC Value"

    def class_cagr(frame) -> float | None:
        end_val = float(frame[end_col].sum())
        if end_val <= 0:
            return None
        for year in years[:-1]:
            start = float(frame[f"{year} LC Value"].sum())
            if start > 0:
                return round(((end_val / start) ** (1 / (end_year - year)) - 1) * 100, 1)
        return None

    levels = []
    for level in ["ATC1", "ATC2", "ATC3", "ATC4"]:
        if level not in mol_df.columns:
            continue
        cls = mol_df[level].mode()
        if cls.empty:
            continue
        cls = str(cls.iloc[0])
        class_df = df_iqvia[df_iqvia[level] == cls]
        by_mol = class_df.groupby("Molecule Combination")[end_col].sum().sort_values(ascending=False)
        class_value = float(by_mol.sum())
        mol_value = float(by_mol.get(mol_upper, 0.0))
        parts = cls.split(" ", 1)
        levels.append({
            "level": level,
            "code": parts[0],
            "name": parts[1] if len(parts) == 2 else cls,
            "value": round(class_value, 0),
            "cagr_pct": class_cagr(class_df),
            "molecule_count": int(class_df["Molecule Combination"].nunique()),
            "rank": int(list(by_mol.index).index(mol_upper) + 1) if mol_upper in by_mol.index else None,
            "share_pct": round(mol_value / class_value * 100, 1) if class_value else None,
        })

    # How much of each level the next level keeps (last level's child is the molecule).
    for i, lv in enumerate(levels):
        child_value = levels[i + 1]["value"] if i + 1 < len(levels) else float(mol_df[end_col].sum())
        lv["child_share_pct"] = round(child_value / lv["value"] * 100, 1) if lv["value"] else None

    num_molecules = len(mol_upper.split(" + ")) if " + " in mol_upper else 1
    mol_series = {y: float(mol_df[f"{y} LC Value"].sum()) / num_molecules for y in years}
    mol_cagr, _ = _series_cagr(mol_series)

    return {
        "found": True,
        "molecule": mol_upper,
        "year": end_year,
        "levels": levels,
        "molecule_value": round(mol_series[end_year], 0),
        "molecule_cagr_pct": mol_cagr,
    }


# ─── Manufacturer breakdown for pie chart ────────────────────────────────────

def get_manufacturer_breakdown(molecule: str, df_iqvia) -> dict:
    """Return top manufacturers + value share for a molecule (for pie chart)."""
    df = df_iqvia[df_iqvia["Molecule Combination"].str.upper() == molecule.upper()].copy()
    if df.empty:
        return {"manufacturers": [], "total": 0, "year": ""}

    value_cols = sorted(c for c in df.columns if c.endswith("LC Value"))
    if not value_cols:
        return {"manufacturers": [], "total": 0, "year": ""}

    # years[-2] rule — most recent year is partial
    col = value_cols[-2] if len(value_cols) >= 2 else value_cols[-1]
    agg = df.groupby("Manufacturer")[col].sum().sort_values(ascending=False).head(10)
    total = float(agg.sum())

    return {
        "manufacturers": [
            {"name": mfr, "value": float(val), "share_pct": round(float(val) / total * 100, 1) if total else 0}
            for mfr, val in agg.items()
        ],
        "total": total,
        "year":  col.split(" ")[0],
    }
