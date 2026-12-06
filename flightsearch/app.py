import asyncio
from datetime import date, timedelta
import pandas as pd
import streamlit as st
import engine as E

st.set_page_config("Unified Flight Search", layout="wide")
st.title("✈️ Unified Flight Search")
c1, c2, c3, c4 = st.columns(4)
origin = c1.text_input("Origin", "TUN")
dests = c2.multiselect("Destinations (Brazil)", list(E.BR_AIRPORTS), list(E.BR_AIRPORTS))
dep = c3.date_input("Departure window", (date.today() + timedelta(5), date.today() + timedelta(6)))
stay = c4.slider("Stay (days)", 3, 40, (15, 20))
f1, f2, f3, f4 = st.columns(4)
passport = f1.selectbox("Passport", ["Tunisia"])
schengen = f1.checkbox("Has a valid Schengen visa (allows self-transfer in Europe)", True)
max_stops = f2.slider("Max total stops (both directions)", 0, 8, 6)
allow_self = f3.checkbox("Include self-transfer", True)
sp_only = f4.checkbox("São Paulo only (GRU/VCP)", False)
st.caption("Baggage: Google Flights prices shown include no checked bag unless the fare includes one — verify on the booking page.")

if st.button("🔎 Search", type="primary"):
    log = st.status("Searching providers in parallel…", expanded=True)
    d0, d1 = (dep if isinstance(dep, tuple) and len(dep) == 2 else (dep[0], dep[0]))
    ranked, _ = asyncio.run(E.search(origin.upper(), dests, d0, d1, tuple(stay), schengen_visa=schengen, log=log.write))
    log.update(label=f"Done — {len(ranked)} unique itineraries", state="complete")
    st.session_state["ranked"] = ranked

ranked = st.session_state.get("ranked")
if ranked:
    rows = [r for r in ranked if r.stops <= max_stops and (allow_self or "SELF" not in r.ticket)
            and (not sp_only or r.destination in E.SAO_PAULO)]
    df = pd.DataFrame([{"EUR": r.eur, "TND": r.tnd, "BRL": r.brl, "Out": r.out_date, "Back": r.ret_date, "Route": r.route,
                        "Airlines": r.airlines, "Stops": r.stops, "Ticket / protection": r.ticket, "Visa (TN passport)": r.visa,
                        "Price status": r.verified, "Provider": r.provider, "Sellers (Cheapflights)": r.sellers,
                        "Book": r.booking_url.split(" || ")[0]} for r in rows])
    st.subheader(f"{len(df)} results (ranked by total EUR)")
    st.dataframe(df, use_container_width=True, column_config={"Book": st.column_config.LinkColumn("Book")}, hide_index=True)
    with st.expander("All booking links per itinerary"):
        for r in rows[:20]:
            st.markdown(f"**€{r.eur:.0f}** {r.route} — " + " · ".join(f"[link {i+1}]({u})" for i, u in enumerate(r.booking_url.split(" || "))))

st.subheader("Provider health")
st.dataframe(pd.DataFrame(E.provider_status() + [(a, b, c, "") for a, b, c in E.STATIC_STATUS],
                          columns=["Provider", "Status", "Detail", "Last checked (UTC)"]), use_container_width=True, hide_index=True)
st.caption(f"FX: {E.fx().get('_src')} · TND/EUR {E.fx().get('TND')} · BRL/EUR {E.fx().get('BRL')}")
