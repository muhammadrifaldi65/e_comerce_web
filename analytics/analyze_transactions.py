"""
Pipeline Analitik Data E-Commerce Falstore (ETL + Pandas + Matplotlib + KPI).

Menerapkan seluruh komponen alur analitik:
1. Extract & Cleaning dari snapshot database pesanan, pembayaran, dan event GA4.
2. Transformasi & Pengolahan Transaksi dengan Pandas (DataFrame, groupby, sum/mean, merge).
3. Visualisasi grafik dengan Matplotlib (Line chart tren penjualan, Bar chart produk terlaris, Funnel).
4. Perhitungan KPI E-Commerce: CVR, AOV, dan CLV.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.ticker as ticker
import pandas as pd


def format_rupiah(value: float, _pos=None) -> str:
    if value >= 1_000_000:
        return f"Rp{value / 1_000_000:.1f} jt"
    if value >= 1_000:
        return f"Rp{value / 1_000:.0f} rb"
    return f"Rp{int(value)}"


def clean_and_transform(raw: dict) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, dict]:
    """Extract, Cleaning, dan Merge data pesanan, item pesanan, serta event GA4."""
    orders_df = pd.DataFrame(raw.get("orders", []))
    items_df = pd.DataFrame(raw.get("orderItems", []))
    events_df = pd.DataFrame(raw.get("events", []))

    cleaning_stats = {
        "raw_orders": len(orders_df),
        "raw_items": len(items_df),
        "raw_events": len(events_df),
        "dropped_invalid_orders": 0,
        "deduplicated_events": 0,
    }

    # --- Cleaning Data Orders ---
    if orders_df.empty:
        orders_df = pd.DataFrame(
            columns=[
                "order_id",
                "user_id",
                "customer_name",
                "customer_email",
                "payment_method",
                "payment_status",
                "order_status",
                "gross_total",
                "payment_fee",
                "created_at",
            ]
        )
    else:
        orders_df = orders_df.drop_duplicates(subset=["order_id"]).copy()
        orders_df["customer_email"] = (
            orders_df["customer_email"].fillna("unknown@falstore.local").astype(str).str.strip().str.lower()
        )
        orders_df["customer_name"] = orders_df["customer_name"].fillna("Pelanggan").astype(str).str.strip()
        orders_df["payment_method"] = orders_df["payment_method"].fillna("unknown").astype(str).str.lower()
        orders_df["payment_status"] = orders_df["payment_status"].fillna("unknown").astype(str).str.lower()
        orders_df["order_status"] = orders_df["order_status"].fillna("pending").astype(str).str.lower()
        orders_df["gross_total"] = pd.to_numeric(orders_df["gross_total"], errors="coerce").fillna(0).clip(lower=0)
        orders_df["payment_fee"] = pd.to_numeric(orders_df["payment_fee"], errors="coerce").fillna(0).clip(lower=0)
        orders_df["net_total"] = (orders_df["gross_total"] - orders_df["payment_fee"]).clip(lower=0)
        orders_df["created_at"] = pd.to_datetime(orders_df["created_at"], errors="coerce", utc=True)
        orders_df = orders_df.dropna(subset=["created_at"])

        # Konversi ke WIB (Asia/Jakarta) untuk pengelompokan tanggal harian & bulanan
        orders_wib = orders_df["created_at"].dt.tz_convert("Asia/Jakarta")
        orders_df["order_date"] = orders_wib.dt.strftime("%Y-%m-%d")
        orders_df["order_month"] = orders_wib.dt.strftime("%Y-%m")

        invalid_mask = (
            (orders_df["order_status"] == "cancelled")
            | (orders_df["payment_status"].isin(["expired", "cancelled"]))
        )
        cleaning_stats["dropped_invalid_orders"] = int(invalid_mask.sum())
        orders_df = orders_df.loc[~invalid_mask].copy()

    # --- Cleaning & Merge Order Items ---
    if items_df.empty:
        items_df = pd.DataFrame(
            columns=["order_id", "product_id", "product_name", "price", "quantity", "discount_amount", "category_name"]
        )
    else:
        items_df = items_df.copy()
        items_df["price"] = pd.to_numeric(items_df["price"], errors="coerce").fillna(0).clip(lower=0)
        items_df["quantity"] = pd.to_numeric(items_df["quantity"], errors="coerce").fillna(0).clip(lower=0)
        items_df["discount_amount"] = pd.to_numeric(items_df["discount_amount"], errors="coerce").fillna(0).clip(lower=0)
        items_df["category_name"] = items_df["category_name"].fillna("Umum").astype(str)
        items_df["line_total"] = items_df["price"] * items_df["quantity"]
        if not orders_df.empty:
            items_df = items_df.merge(
                orders_df[["order_id", "order_date", "order_month", "payment_status"]],
                on="order_id",
                how="inner",
            )
        else:
            items_df = items_df.iloc[0:0]

    # --- Cleaning Data Events (GA4 / First-party) ---
    if events_df.empty:
        events_df = pd.DataFrame(
            columns=["id", "session_id", "visitor_id", "user_id", "event_name", "page_path", "product_id", "order_id", "value", "created_at"]
        )
    else:
        before_dedup = len(events_df)
        events_df = events_df.drop_duplicates(subset=["id"]).copy()
        events_df["created_at"] = pd.to_datetime(events_df["created_at"], errors="coerce", utc=True)
        events_df = events_df.dropna(subset=["created_at", "session_id", "visitor_id", "event_name"])
        events_df["event_date"] = events_df["created_at"].dt.tz_convert("Asia/Jakarta").dt.strftime("%Y-%m-%d")
        cleaning_stats["deduplicated_events"] = int(before_dedup - len(events_df))

    return orders_df, items_df, events_df, cleaning_stats


def compute_analysis_and_kpis(
    orders_df: pd.DataFrame,
    items_df: pd.DataFrame,
    events_df: pd.DataFrame,
    cleaning_stats: dict,
) -> tuple[dict, pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Analisis transaksi dengan Pandas groupby/sum/mean dan perhitungan CVR, AOV, CLV."""
    # Penjualan per hari (groupby + sum + mean)
    if orders_df.empty:
        daily_df = pd.DataFrame(columns=["order_date", "orders_count", "total_sales", "avg_order_value"])
        monthly_df = pd.DataFrame(columns=["order_month", "orders_count", "total_sales", "avg_order_value"])
        top_customers_df = pd.DataFrame(columns=["customer_email", "customer_name", "order_count", "total_spent", "avg_order_value"])
    else:
        paid_df = orders_df[orders_df["payment_status"] == "paid"]
        revenue_df = paid_df if not paid_df.empty else orders_df

        daily_df = (
            revenue_df.groupby("order_date", as_index=False)
            .agg(
                orders_count=("order_id", "count"),
                total_sales=("gross_total", "sum"),
                avg_order_value=("gross_total", "mean"),
            )
            .sort_values("order_date")
        )
        monthly_df = (
            revenue_df.groupby("order_month", as_index=False)
            .agg(
                orders_count=("order_id", "count"),
                total_sales=("gross_total", "sum"),
                avg_order_value=("gross_total", "mean"),
            )
            .sort_values("order_month")
        )
        top_customers_df = (
            orders_df.groupby("customer_email", as_index=False)
            .agg(
                customer_name=("customer_name", "last"),
                order_count=("order_id", "count"),
                total_spent=("gross_total", "sum"),
                avg_order_value=("gross_total", "mean"),
                first_order=("created_at", "min"),
                last_order=("created_at", "max"),
            )
            .sort_values(["order_count", "total_spent"], ascending=[False, False])
        )

    # Produk terlaris (groupby + sum)
    if items_df.empty:
        top_products_df = pd.DataFrame(columns=["product_name", "category_name", "units_sold", "revenue"])
    else:
        top_products_df = (
            items_df.groupby(["product_name", "category_name"], as_index=False)
            .agg(units_sold=("quantity", "sum"), revenue=("line_total", "sum"))
            .sort_values(["units_sold", "revenue"], ascending=[False, False])
        )

    # Metrik GA4 & Funnel
    unique_visitors = int(events_df["visitor_id"].nunique()) if not events_df.empty else 0
    total_sessions = int(events_df["session_id"].nunique()) if not events_df.empty else 0
    key_actions = {"view_item", "add_to_cart", "add_to_wishlist", "view_cart", "begin_checkout", "purchase", "search", "session_engage"}
    if not events_df.empty:
        sess_grp = events_df.groupby("session_id").agg(
            page_views=("event_name", lambda s: int((s == "page_view").sum())),
            actions=("event_name", lambda s: int(s.isin(key_actions).sum())),
        )
        bounced_sessions = int(((sess_grp["page_views"] <= 1) & (sess_grp["actions"] == 0)).sum())
    else:
        bounced_sessions = 0
    bounce_rate = round((bounced_sessions / total_sessions) * 100, 2) if total_sessions > 0 else 0.0

    funnel_steps = [
        ("view_item", "Lihat Produk"),
        ("add_to_cart", "Tambah Keranjang"),
        ("begin_checkout", "Checkout"),
        ("purchase", "Beli"),
    ]
    funnel = []
    for step_key, step_label in funnel_steps:
        step_sessions = (
            int(events_df.loc[events_df["event_name"] == step_key, "session_id"].nunique())
            if not events_df.empty
            else 0
        )
        funnel.append({"step": step_key, "label": step_label, "sessions": step_sessions})

    # KPI E-Commerce: CVR, AOV, CLV
    total_orders = int(len(orders_df))
    paid_subset = orders_df[orders_df["payment_status"] == "paid"] if not orders_df.empty else orders_df
    tx_for_aov = int(len(paid_subset)) if not paid_subset.empty else total_orders
    total_sales_for_aov = float(paid_subset["gross_total"].sum()) if not paid_subset.empty else float(orders_df["gross_total"].sum() if not orders_df.empty else 0)

    visitor_base = unique_visitors if unique_visitors > 0 else total_sessions
    cvr = round((total_orders / visitor_base) * 100, 2) if visitor_base > 0 else 0.0
    aov = round(total_sales_for_aov / tx_for_aov, 2) if tx_for_aov > 0 else 0.0

    if not top_customers_df.empty:
        avg_freq = float(top_customers_df["order_count"].mean())
        span_months = ((top_customers_df["last_order"] - top_customers_df["first_order"]).dt.total_seconds() / 2592000.0 + 1.0).clip(lower=1.0)
        avg_lifespan_months = float(span_months.mean())
    else:
        avg_freq = 0.0
        avg_lifespan_months = 1.0
    clv = round(aov * avg_freq * avg_lifespan_months, 2)

    summary = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "cleaning": cleaning_stats,
        "engagement": {
            "users": unique_visitors,
            "sessions": total_sessions,
            "bounced_sessions": bounced_sessions,
            "bounce_rate": bounce_rate,
        },
        "funnel": funnel,
        "kpis": {
            "cvr_percent": cvr,
            "aov_idr": aov,
            "clv_idr": clv,
            "avg_frequency": round(avg_freq, 2),
            "avg_lifespan_months": round(avg_lifespan_months, 2),
            "total_orders": total_orders,
            "paid_orders": int(len(paid_subset)) if not orders_df.empty else 0,
            "total_revenue_idr": round(total_sales_for_aov, 2),
        },
        "daily_sales": daily_df.to_dict(orient="records"),
        "monthly_sales": monthly_df.to_dict(orient="records"),
        "top_products": top_products_df.head(10).to_dict(orient="records"),
        "top_customers": [
            {
                "customer_name": row["customer_name"],
                "customer_email": row["customer_email"],
                "order_count": int(row["order_count"]),
                "total_spent": float(row["total_spent"]),
                "avg_order_value": round(float(row["avg_order_value"]), 2),
            }
            for _, row in top_customers_df.head(10).iterrows()
        ],
    }
    return summary, daily_df, monthly_df, top_products_df


def render_charts(output_dir: Path, monthly_df: pd.DataFrame, daily_df: pd.DataFrame, top_products_df: pd.DataFrame, funnel: list[dict]) -> None:
    """Buat visualisasi Matplotlib: Line chart tren penjualan & Bar chart produk terlaris."""
    plt.rcParams.update({"font.size": 10, "axes.edgecolor": "#d1d5db", "axes.linewidth": 0.8})

    # 1. Line Chart: Tren Penjualan Bulanan (monthly_sales_trend.png)
    fig, ax = plt.subplots(figsize=(8.5, 4.2), dpi=130)
    if monthly_df.empty:
        ax.text(0.5, 0.5, "Belum ada data transaksi bulanan", ha="center", va="center", color="#6b7280", fontsize=12)
        ax.set_axis_off()
    else:
        ax.plot(monthly_df["order_month"], monthly_df["total_sales"], marker="o", linewidth=2.4, color="#d10024", label="Penjualan (Rp)")
        ax.fill_between(monthly_df["order_month"], monthly_df["total_sales"], color="#d10024", alpha=0.1)
        ax.set_title("Tren Penjualan Bulanan Falstore (Matplotlib Line Chart)", fontweight="bold", pad=12)
        ax.set_xlabel("Bulan")
        ax.set_ylabel("Total Penjualan (Rp)")
        ax.yaxis.set_major_formatter(ticker.FuncFormatter(format_rupiah))
        ax.grid(axis="y", linestyle="--", alpha=0.45)
        for x, y in zip(monthly_df["order_month"], monthly_df["total_sales"]):
            ax.annotate(format_rupiah(y), (x, y), textcoords="offset points", xytext=(0, 8), ha="center", fontsize=8.5)
    fig.tight_layout()
    fig.savefig(output_dir / "monthly_sales_trend.png")
    plt.close(fig)

    # 2. Line Chart: Tren Penjualan Harian (daily_sales_trend.png)
    fig, ax = plt.subplots(figsize=(8.5, 4.2), dpi=130)
    if daily_df.empty:
        ax.text(0.5, 0.5, "Belum ada data transaksi harian", ha="center", va="center", color="#6b7280", fontsize=12)
        ax.set_axis_off()
    else:
        recent = daily_df.tail(30)
        ax.plot(recent["order_date"], recent["total_sales"], marker="o", linewidth=2.0, color="#15161d")
        ax.fill_between(recent["order_date"], recent["total_sales"], color="#15161d", alpha=0.08)
        ax.set_title("Penjualan Harian (30 Hari Terakhir)", fontweight="bold", pad=12)
        ax.set_xlabel("Tanggal")
        ax.set_ylabel("Total Penjualan (Rp)")
        ax.yaxis.set_major_formatter(ticker.FuncFormatter(format_rupiah))
        plt.setp(ax.get_xticklabels(), rotation=35, ha="right", fontsize=8)
        ax.grid(axis="y", linestyle="--", alpha=0.45)
    fig.tight_layout()
    fig.savefig(output_dir / "daily_sales_trend.png")
    plt.close(fig)

    # 3. Bar Chart: Produk Terlaris (top_products_bar.png)
    fig, ax = plt.subplots(figsize=(8.5, 4.4), dpi=130)
    if top_products_df.empty:
        ax.text(0.5, 0.5, "Belum ada data penjualan produk", ha="center", va="center", color="#6b7280", fontsize=12)
        ax.set_axis_off()
    else:
        top8 = top_products_df.head(8).iloc[::-1]
        bars = ax.barh(top8["product_name"], top8["units_sold"], color="#d10024", height=0.6)
        ax.set_title("Produk Terlaris Berdasarkan Unit Terjual (Matplotlib Bar Chart)", fontweight="bold", pad=12)
        ax.set_xlabel("Jumlah Terjual (Unit)")
        ax.grid(axis="x", linestyle="--", alpha=0.45)
        for bar in bars:
            width = bar.get_width()
            ax.text(width + 0.15, bar.get_y() + bar.get_height() / 2, f"{int(width)} unit", va="center", fontsize=8.5)
    fig.tight_layout()
    fig.savefig(output_dir / "top_products_bar.png")
    plt.close(fig)

    # 4. Bar Chart: Funnel Konversi GA4 (funnel_chart.png)
    fig, ax = plt.subplots(figsize=(7.5, 3.8), dpi=130)
    labels = [f["label"] for f in funnel]
    values = [f["sessions"] for f in funnel]
    colors = ["#1d4ed8", "#2563eb", "#f59e0b", "#16a34a"]
    bars = ax.bar(labels, values, color=colors, width=0.55)
    ax.set_title("Funnel Konversi Pengunjung (Sesi)", fontweight="bold", pad=12)
    ax.set_ylabel("Jumlah Sesi")
    ax.grid(axis="y", linestyle="--", alpha=0.45)
    for bar in bars:
        h = bar.get_height()
        ax.text(bar.get_x() + bar.get_width() / 2, h + 0.1, str(int(h)), ha="center", va="bottom", fontsize=9)
    fig.tight_layout()
    fig.savefig(output_dir / "funnel_chart.png")
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser(description="Analisis Transaksi & Visualisasi Falstore")
    parser.add_argument("--input", required=True, help="Path file JSON snapshot dari ETL")
    parser.add_argument("--output-dir", required=True, help="Direktori output summary.json, CSV, dan PNG")
    args = parser.parse_args()

    input_path = Path(args.input)
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    with input_path.open("r", encoding="utf-8") as fh:
        raw = json.load(fh)

    orders_df, items_df, events_df, cleaning_stats = clean_and_transform(raw)
    summary, daily_df, monthly_df, top_products_df = compute_analysis_and_kpis(
        orders_df, items_df, events_df, cleaning_stats
    )

    # Simpan dataset bersih hasil Pandas untuk inspeksi / Tableau
    orders_df.to_csv(output_dir / "clean_orders.csv", index=False, encoding="utf-8-sig")
    daily_df.to_csv(output_dir / "daily_sales_pandas.csv", index=False, encoding="utf-8-sig")
    top_products_df.to_csv(output_dir / "top_products_pandas.csv", index=False, encoding="utf-8-sig")

    with (output_dir / "summary.json").open("w", encoding="utf-8") as fh:
        json.dump(summary, fh, indent=2, ensure_ascii=False)

    render_charts(output_dir, monthly_df, daily_df, top_products_df, summary["funnel"])
    print(
        f"Analisis Python selesai: {summary['kpis']['total_orders']} pesanan valid, "
        f"CVR={summary['kpis']['cvr_percent']}%, AOV=Rp{int(summary['kpis']['aov_idr'])}, "
        f"CLV=Rp{int(summary['kpis']['clv_idr'])}"
    )


if __name__ == "__main__":
    main()
