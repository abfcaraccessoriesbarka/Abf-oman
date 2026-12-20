/* ABF SMART PRO — real billing (Supabase Auth + Postgres, RLS staff-only).
   No demo/seed data. Real data lives only in Supabase; the browser keeps
   just the Supabase auth session. */
(function () {
  "use strict";
  var ALLOWED = ["abufathimaoman@gmail.com", "abf.barka@gmail.com"];
  var cfg = window.ABF_BILLING_CONFIG || {};
  var configured = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY &&
    cfg.SUPABASE_URL.indexOf("REPLACE_") !== 0 &&
    cfg.SUPABASE_ANON_KEY.indexOf("REPLACE_") !== 0;
  var sb = null;
  if (configured && window.supabase) {
    sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  }

  var state = { user: null, customers: [], products: [], invoices: [], expenses: [], paymentInvoice: null };
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  function esc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) { return "OMR " + Number(n || 0).toFixed(3); }
  function today() { return new Date().toISOString().slice(0, 10); }
  function statusPill(s) {
    var map = { paid: ["Paid", "green"], unpaid: ["Unpaid", "red"],
      partially_paid: ["Partially Paid", "amber"], draft: ["Draft", "grey"], voided: ["Voided", "grey"] };
    var m = map[s] || [s, "grey"];
    return '<span class="pill ' + m[1] + '">' + esc(m[0]) + "</span>";
  }
  function showError(msg) {
    var el = $("#appError");
    el.textContent = msg || ""; el.style.display = msg ? "block" : "none";
  }
  function customerName(id) {
    var c = state.customers.filter(function (x) { return x.id === id; })[0];
    return c ? c.name : "—";
  }
  function fail(e) { showError((e && e.message) || String(e)); }

  /* ---------- auth ---------- */
  function showLogin(msg) {
    $("#loginView").style.display = "flex";
    $("#appView").style.display = "none";
    var err = $("#loginError");
    err.textContent = msg || ""; err.style.display = msg ? "block" : "none";
  }
  function showApp() {
    $("#loginView").style.display = "none";
    $("#appView").style.display = "grid";
    $("#userEmail").textContent = state.user ? state.user.email : "";
  }

  async function init() {
    if (!configured || !sb) {
      $("#configNotice").style.display = "block";
      $("#loginBtn").disabled = true;
      showLogin("");
      return;
    }
    var res = await sb.auth.getSession();
    await handleSession(res.data && res.data.session);
    sb.auth.onAuthStateChange(function (_evt, session) { handleSession(session); });
  }

  async function handleSession(session) {
    if (!session || !session.user) { state.user = null; showLogin(""); return; }
    var email = (session.user.email || "").toLowerCase();
    if (ALLOWED.indexOf(email) === -1) {
      await sb.auth.signOut();
      state.user = null;
      showLogin("This account is not allowed for ABF billing.");
      return;
    }
    state.user = session.user;
    showApp();
    await loadAll();
  }

  $("#loginForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    if (!sb) return;
    $("#loginBtn").disabled = true;
    var res = await sb.auth.signInWithPassword({
      email: $("#loginEmail").value.trim(),
      password: $("#loginPassword").value
    });
    $("#loginBtn").disabled = false;
    if (res.error) showLogin(res.error.message);
    // success is handled by onAuthStateChange
  });

  $("#resetBtn").addEventListener("click", async function () {
    if (!sb) return;
    var email = $("#loginEmail").value.trim();
    if (!email) { showLogin("Type your email first, then tap the reset link."); return; }
    var res = await sb.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + window.location.pathname
    });
    showLogin(res.error ? res.error.message :
      "Reset link sent to " + email + ". Open it, then sign in with your new password.");
  });

  $("#logoutBtn").addEventListener("click", async function () { if (sb) await sb.auth.signOut(); });
  $("#refreshBtn").addEventListener("click", loadAll);

  /* ---------- data ---------- */
  async function loadAll() {
    if (!sb || !state.user) return;
    showError("");
    try {
      var results = await Promise.all([
        sb.from("customers").select("*").order("name"),
        sb.from("products").select("*").order("name"),
        sb.from("invoices").select("*").order("created_at", { ascending: false }),
        sb.from("expenses").select("*").order("expense_date", { ascending: false })
      ]);
      results.forEach(function (r) { if (r.error) throw r.error; });
      state.customers = results[0].data || [];
      state.products = results[1].data || [];
      state.invoices = results[2].data || [];
      state.expenses = results[3].data || [];
      render();
    } catch (e) { fail(e); }
  }

  function issued() {
    return state.invoices.filter(function (i) {
      return ["unpaid", "partially_paid", "paid"].indexOf(i.status) !== -1;
    });
  }

  function render() {
    var iss = issued();
    var salesToday = iss.filter(function (i) { return i.issue_date === today(); })
      .reduce(function (a, i) { return a + Number(i.total_omr); }, 0);
    $("#sales").textContent = money(salesToday);
    $("#icount").textContent = state.invoices.length;
    $("#pcount").textContent = state.products.length;
    $("#low").textContent = state.products.filter(function (p) {
      return !p.is_service && p.quantity <= p.low_stock_threshold;
    }).length;

    function invRow(i, actions) {
      var bal = Number(i.total_omr) - Number(i.paid_omr);
      var base = "<td>" + esc(i.invoice_number || "(draft)") + "</td><td>" +
        esc(customerName(i.customer_id)) + "</td>";
      if (!actions) {
        return "<tr>" + base + "<td>" + money(i.total_omr) + "</td><td>" +
          money(bal) + "</td><td>" + statusPill(i.status) + "</td></tr>";
      }
      var btns = [];
      if (i.status === "draft") btns.push('<button class="btn small" data-act="issue" data-id="' + i.id + '">Issue</button>');
      if (i.status === "unpaid" || i.status === "partially_paid")
        btns.push('<button class="btn small" data-act="pay" data-id="' + i.id + '">Payment</button>');
      if (i.status !== "draft") btns.push('<button class="btn small" data-act="print" data-id="' + i.id + '">Print</button>');
      if (i.status !== "voided") btns.push('<button class="btn small" data-act="void" data-id="' + i.id + '">Void</button>');
      return "<tr>" + base + "<td>" + esc(i.issue_date || "—") + "</td><td>" + money(i.total_omr) +
        "</td><td>" + money(i.paid_omr) + "</td><td>" + money(bal) + "</td><td>" +
        statusPill(i.status) + "</td><td>" + btns.join(" ") + "</td></tr>";
    }

    $("#recent").innerHTML = state.invoices.slice(0, 5).map(function (i) { return invRow(i, false); }).join("") ||
      '<tr><td colspan="5" class="empty">No invoices yet</td></tr>';
    $("#invoicesRows").innerHTML = state.invoices.map(function (i) { return invRow(i, true); }).join("") ||
      '<tr><td colspan="8" class="empty">No invoices yet — create your first invoice</td></tr>';

    $("#productsRows").innerHTML = state.products.map(function (p) {
      return "<tr><td>" + esc(p.code || "—") + "</td><td>" + esc(p.name) +
        (p.is_service ? ' <span class="pill grey">Service</span>' : "") + "</td><td>" +
        esc(p.category || "—") + "</td><td>" + (p.is_service ? "—" : p.quantity) + "</td><td>" +
        money(p.price_omr) + '</td><td>' + (p.is_service ? "" :
          '<button class="btn small" data-act="stock" data-id="' + p.id + '">Adjust stock</button>') +
        "</td></tr>";
    }).join("") || '<tr><td colspan="6" class="empty">No products yet</td></tr>';

    $("#customersRows").innerHTML = state.customers.map(function (c) {
      return "<tr><td>" + esc(c.name) + "</td><td>" + esc(c.phone || "—") + "</td><td>" +
        esc(c.vehicle || "—") + "</td></tr>";
    }).join("") || '<tr><td colspan="3" class="empty">No customers yet</td></tr>';

    $("#expensesRows").innerHTML = state.expenses.map(function (x) {
      return "<tr><td>" + esc(x.expense_date) + "</td><td>" + esc(x.category || "—") +
        "</td><td>" + esc(x.description) + "</td><td>" + money(x.amount_omr) + "</td></tr>";
    }).join("") || '<tr><td colspan="4" class="empty">No expenses yet</td></tr>';

    var total = iss.reduce(function (a, i) { return a + Number(i.total_omr); }, 0);
    var paid = iss.reduce(function (a, i) { return a + Number(i.paid_omr); }, 0);
    var exp = state.expenses.reduce(function (a, x) { return a + Number(x.amount_omr); }, 0);
    $("#rsales").textContent = money(total);
    $("#rpaid").textContent = money(paid);
    $("#ropen").textContent = money(total - paid);
    $("#rexp").textContent = money(exp);
    var ym = today().slice(0, 7);
    var mSales = iss.filter(function (i) { return (i.issue_date || "").slice(0, 7) === ym; })
      .reduce(function (a, i) { return a + Number(i.total_omr); }, 0);
    var mExp = state.expenses.filter(function (x) { return (x.expense_date || "").slice(0, 7) === ym; })
      .reduce(function (a, x) { return a + Number(x.amount_omr); }, 0);
    $("#monthReport").textContent = ym + " — Sales " + money(mSales) +
      " • Expenses " + money(mExp) + " • Net " + money(mSales - mExp);

    $("#icustomer").innerHTML = '<option value="">Walk-in / no customer</option>' +
      state.customers.map(function (c) {
        return '<option value="' + c.id + '">' + esc(c.name) + "</option>";
      }).join("");
  }

  /* ---------- navigation / modals ---------- */
  function go(page) {
    $$(".section").forEach(function (s) { s.classList.toggle("active", s.id === page); });
    $$("[data-page]").forEach(function (b) { b.classList.toggle("active", b.dataset.page === page); });
    $("#title").textContent = page.charAt(0).toUpperCase() + page.slice(1);
  }
  document.addEventListener("click", function (e) {
    var p = e.target.closest("[data-page]"); if (p) go(p.dataset.page);
    var g = e.target.closest("[data-goto]"); if (g) go(g.dataset.goto);
    var o = e.target.closest("[data-open]");
    if (o) { openModal(o.dataset.open); }
    if (e.target.matches("[data-close]")) e.target.closest(".modal").classList.remove("open");
    var a = e.target.closest("[data-act]");
    if (a) invoiceAction(a.dataset.act, a.dataset.id);
  });
  function openModal(id) {
    if (id === "invoiceModal") resetInvoiceForm();
    if (id === "expenseModal") $("#edate").value = today();
    document.getElementById(id).classList.add("open");
  }
  function closeModal(id) { document.getElementById(id).classList.remove("open"); }

  /* ---------- invoice form ---------- */
  function itemRowHtml() {
    var opts = '<option value="">Custom item / service</option>' + state.products.map(function (p) {
      return '<option value="' + p.id + '" data-price="' + p.price_omr + '">' +
        esc(p.name) + (p.is_service ? " (service)" : " — stock " + p.quantity) + "</option>";
    }).join("");
    return '<div class="itemrow">' +
      '<select class="it-product">' + opts + "</select>" +
      '<input class="it-qty" type="number" min="0.001" step="0.001" value="1" aria-label="Quantity">' +
      '<input class="it-price" type="number" min="0" step="0.001" value="0" aria-label="Unit price OMR">' +
      '<button type="button" class="btn small it-remove">✕</button>' +
      '<input class="it-desc full" placeholder="Description (for custom item)" style="grid-column:1/-1">' +
      "</div>";
  }
  function resetInvoiceForm() {
    $("#itemRows").innerHTML = itemRowHtml();
    $("#inotes").value = "";
    bindItemRows(); updateInvoiceTotal();
  }
  function bindItemRows() {
    $$("#itemRows .it-product").forEach(function (sel) {
      sel.onchange = function () {
        var opt = sel.options[sel.selectedIndex];
        var row = sel.closest(".itemrow");
        if (opt && opt.dataset.price) row.querySelector(".it-price").value = opt.dataset.price;
        updateInvoiceTotal();
      };
    });
    $$("#itemRows .it-qty, #itemRows .it-price").forEach(function (inp) {
      inp.oninput = updateInvoiceTotal;
    });
    $$("#itemRows .it-remove").forEach(function (btn) {
      btn.onclick = function () { btn.closest(".itemrow").remove(); updateInvoiceTotal(); };
    });
  }
  function collectItems() {
    return $$("#itemRows .itemrow").map(function (row) {
      var sel = row.querySelector(".it-product");
      var desc = row.querySelector(".it-desc").value.trim();
      if (!desc && sel.value) desc = sel.options[sel.selectedIndex].textContent.replace(/ — stock.*$/, "").replace(/ \(service\)$/, "");
      return {
        product_id: sel.value || null,
        description: desc || "Item",
        quantity: Number(row.querySelector(".it-qty").value),
        unit_price_omr: Number(row.querySelector(".it-price").value)
      };
    }).filter(function (i) { return i.quantity > 0; });
  }
  function updateInvoiceTotal() {
    var t = collectItems().reduce(function (a, i) { return a + i.quantity * i.unit_price_omr; }, 0);
    $("#invoiceTotal").textContent = "Total: " + money(t);
  }
  $("#addItemBtn").addEventListener("click", function () {
    $("#itemRows").insertAdjacentHTML("beforeend", itemRowHtml());
    bindItemRows(); updateInvoiceTotal();
  });

  async function submitInvoice(issue) {
    var items = collectItems();
    if (!items.length) { showError("Add at least one item."); return; }
    try {
      var res = await sb.rpc("create_invoice", {
        p_customer_id: $("#icustomer").value || null,
        p_items: items, p_issue: issue, p_notes: $("#inotes").value.trim() || null
      });
      if (res.error) throw res.error;
      closeModal("invoiceModal");
      await loadAll(); go("invoices");
    } catch (e) { fail(e); }
  }
  $("#invoiceForm").addEventListener("submit", function (e) { e.preventDefault(); submitInvoice(false); });
  $("#issueBtn").addEventListener("click", function () { submitInvoice(true); });

  /* ---------- invoice actions ---------- */
  async function invoiceAction(act, id) {
    try {
      if (act === "issue") {
        if (!confirm("Issue this invoice? Stock will be deducted.")) return;
        var r1 = await sb.rpc("issue_invoice", { p_invoice_id: id });
        if (r1.error) throw r1.error;
        await loadAll();
      } else if (act === "void") {
        if (!confirm("Void this invoice? Stock will be restored if it was issued.")) return;
        var r2 = await sb.rpc("void_invoice", { p_invoice_id: id });
        if (r2.error) throw r2.error;
        await loadAll();
      } else if (act === "pay") {
        var inv = state.invoices.filter(function (i) { return i.id === id; })[0];
        state.paymentInvoice = inv;
        var bal = Number(inv.total_omr) - Number(inv.paid_omr);
        $("#paymentInfo").textContent = (inv.invoice_number || "") + " — balance " + money(bal);
        $("#payAmount").value = bal.toFixed(3);
        $("#payAmount").max = bal.toFixed(3);
        $("#payDate").value = today();
        openModal("paymentModal");
      } else if (act === "print") {
        await printInvoice(id);
      } else if (act === "stock") {
        var p = state.products.filter(function (x) { return x.id === id; })[0];
        var v = prompt("Adjust stock for " + p.name + " (current " + p.quantity +
          "). Enter change, e.g. 10 to add, -2 to remove:");
        if (v === null) return;
        var change = parseInt(v, 10);
        if (!change) { showError("Enter a non-zero whole number."); return; }
        var r3 = await sb.rpc("adjust_stock", {
          p_product_id: id, p_change: change, p_reason: "manual_adjustment"
        });
        if (r3.error) throw r3.error;
        await loadAll();
      }
    } catch (e) { fail(e); }
  }

  $("#paymentForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    try {
      var res = await sb.rpc("record_payment", {
        p_invoice_id: state.paymentInvoice.id,
        p_amount: Number($("#payAmount").value),
        p_method: $("#payMethod").value,
        p_paid_on: $("#payDate").value,
        p_note: $("#payNote").value.trim() || null
      });
      if (res.error) throw res.error;
      closeModal("paymentModal");
      await loadAll();
    } catch (err) { fail(err); }
  });

  async function printInvoice(id) {
    var inv = state.invoices.filter(function (i) { return i.id === id; })[0];
    var itemsRes = await sb.from("invoice_items").select("*").eq("invoice_id", id);
    if (itemsRes.error) throw itemsRes.error;
    var payRes = await sb.from("payments").select("*").eq("invoice_id", id).order("paid_on");
    if (payRes.error) throw payRes.error;
    var cust = state.customers.filter(function (c) { return c.id === inv.customer_id; })[0];
    var rows = (itemsRes.data || []).map(function (it) {
      return "<tr><td>" + esc(it.description) + "</td><td>" + esc(it.quantity) + "</td><td>" +
        money(it.unit_price_omr) + "</td><td>" + money(it.line_total_omr) + "</td></tr>";
    }).join("");
    var pays = (payRes.data || []).map(function (p) {
      return "<tr><td>" + esc(p.paid_on) + "</td><td>" + esc(p.method.replace("_", " ")) +
        "</td><td>" + money(p.amount_omr) + "</td></tr>";
    }).join("");
    $("#printArea").innerHTML =
      "<h1>Abu Fatima Car Accessories</h1>" +
      "<p>Barka, Opposite the Bridge, Oman<br>WhatsApp 94652319 • Call 77182319</p>" +
      "<h2>Invoice " + esc(inv.invoice_number || "(draft)") + "</h2>" +
      "<p>Date: " + esc(inv.issue_date || today()) + "<br>Customer: " +
      esc(cust ? cust.name : "Walk-in") + (cust && cust.phone ? " • " + esc(cust.phone) : "") +
      (cust && cust.vehicle ? "<br>Vehicle: " + esc(cust.vehicle) : "") + "</p>" +
      "<table><thead><tr><th>Item</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead>" +
      "<tbody>" + rows + "</tbody></table>" +
      '<p class="tot">Total: ' + money(inv.total_omr) + "<br>Paid: " + money(inv.paid_omr) +
      "<br>Balance: " + money(Number(inv.total_omr) - Number(inv.paid_omr)) + "</p>" +
      (pays ? "<h3>Payments</h3><table><thead><tr><th>Date</th><th>Method</th><th>Amount</th></tr></thead><tbody>" + pays + "</tbody></table>" : "") +
      (inv.notes ? "<p>" + esc(inv.notes) + "</p>" : "") +
      "<p>Thank you for your business.</p>" +
      '<div class="sealwrap"><img src="images/company-seal.svg" alt="Company seal"></div>';
    window.print();
  }

  /* ---------- create customer / product / expense ---------- */
  $("#customerForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    try {
      var res = await sb.from("customers").insert({
        name: $("#cn").value.trim(), phone: $("#cp").value.trim() || null,
        vehicle: $("#cv").value.trim() || null, notes: $("#cnotes").value.trim() || null
      });
      if (res.error) throw res.error;
      e.target.reset(); closeModal("customerModal"); await loadAll();
    } catch (err) { fail(err); }
  });

  $("#productForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    try {
      var qty = parseInt($("#pq").value, 10) || 0;
      var res = await sb.from("products").insert({
        code: $("#pc").value.trim() || null, name: $("#pn").value.trim(),
        category: $("#pca").value.trim() || null, quantity: qty,
        price_omr: Number($("#pp").value) || 0,
        low_stock_threshold: parseInt($("#plow").value, 10) || 0,
        is_service: $("#pservice").checked
      }).select("id").single();
      if (res.error) throw res.error;
      if (qty > 0 && !$("#pservice").checked) {
        var mv = await sb.from("stock_movements").insert({
          product_id: res.data.id, quantity_change: qty, reason: "opening_stock"
        });
        if (mv.error) throw mv.error;
      }
      e.target.reset(); closeModal("productModal"); await loadAll();
    } catch (err) { fail(err); }
  });

  $("#expenseForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    try {
      var res = await sb.from("expenses").insert({
        category: $("#ec").value.trim() || null, description: $("#ed").value.trim(),
        amount_omr: Number($("#ea").value), expense_date: $("#edate").value
      });
      if (res.error) throw res.error;
      e.target.reset(); closeModal("expenseModal"); await loadAll();
    } catch (err) { fail(err); }
  });

  init();
})();
