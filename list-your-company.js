// "List your company": a county picker and checks before sending. The form works
// without this file (the server checks everything again).
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var form = $("listForm"), state = $("lcState"), whole = $("lcWhole"), text = $("lcCounties"), pick = $("lcPick"), list = $("lcPickList");
  if (!form) return;
  var data = null;
  function picking() { return !!(data && data[state.value]); }
  function sync() {
    if (picking()) text.value = [].map.call(list.querySelectorAll("input:checked"), function (i) { return i.value; }).join(", ");
    pick.hidden = !picking() || whole.checked;
    $("lcCountiesText").hidden = picking() || whole.checked;
  }
  function draw() {
    list.textContent = "";
    text.value = "";
    if (picking()) {
      pick.querySelector("legend").textContent = state.value === "LA" ? "Parishes you serve" : "Counties you serve";
      Object.keys(data[state.value]).sort().forEach(function (name) {
        var l = document.createElement("label"), i = document.createElement("input");
        l.className = "lc-check"; i.type = "checkbox"; i.value = name;
        l.appendChild(i); l.appendChild(document.createTextNode(name)); list.appendChild(l);
      });
    }
    sync();
  }
  // Empty required values get a plain message on the field itself.
  function check() {
    var phone = $("lcPhone"), site = $("lcWebsite"), anyCounty = whole.checked || text.value.trim();
    phone.setCustomValidity(phone.value.trim() || site.value.trim() ? "" : "Give a phone number or a website.");
    if (phone.value.trim() && !/^[0-9+(). -]{7,30}( ?(x|ext\.?) ?[0-9]{1,6})?$/.test(phone.value.trim())) phone.setCustomValidity("Use numbers only, for example 555 010 0199.");
    site.setCustomValidity(/^http:/i.test(site.value.trim()) ? "The website must start with https." : "");
    whole.setCustomValidity(anyCounty ? "" : "Choose at least one county, or the whole state.");
  }
  fetch("county-centroids.json").then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
    var typed = text.value; data = d; if (typed.trim()) { data = null; return; } draw();
  }).catch(function () {});
  state.addEventListener("change", draw);
  form.addEventListener("input", function () { sync(); check(); });
  form.addEventListener("change", function () { sync(); check(); });
  sync(); check();
  var done = location.hash.length > 1 && $(location.hash.slice(1));
  if (done && done.classList.contains("lc-result")) done.focus();
})();
