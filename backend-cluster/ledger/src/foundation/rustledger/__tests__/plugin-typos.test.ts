import { refusedPlugin } from "../plugin-typos";

const unknown = (name: string) =>
  `Unknown plugin "${name}": Beancount.io can't run this plugin`;

describe("refusedPlugin", () => {
  // w21/902: a misspelled built-in plugin read as a missing engine feature.
  it("names a typo as unknown and suggests the plugin it is near", () => {
    expect(refusedPlugin("beancount.plugins.auto_acounts")).toEqual({
      message: unknown("beancount.plugins.auto_acounts"),
      hint: 'Did you mean "beancount.plugins.auto_accounts"?',
    });
  });

  it("offers removal and supported examples for a name near nothing", () => {
    expect(refusedPlugin("beancount.plugins.zzzzzzzzzzzz")).toEqual({
      message: unknown("beancount.plugins.zzzzzzzzzzzz"),
      hint: expect.stringMatching(
        /Remove.*zzzzzzzzzzzz.*beancount\.plugins\.auto_accounts/u,
      ),
    });
  });

  // w1/208: a bare name the engine does not know was dropped as a missing
  // document. The hint names the spelling Beancount imports.
  it("names an unknown bare plugin and suggests the shipped module", () => {
    expect(refusedPlugin("noduplicate")).toEqual({
      message: unknown("noduplicate"),
      hint: 'Did you mean "beancount.plugins.noduplicates"?',
    });
    expect(refusedPlugin("qa_nonexistent_plugin")).toEqual({
      message: unknown("qa_nonexistent_plugin"),
      hint: expect.stringContaining(
        'Remove the plugin line for "qa_nonexistent_plugin"',
      ),
    });
  });

  // w31-routine/172: the engine runs these natively; stock Beancount 3.2.3 cannot
  // import any of them.
  it("refuses a bare stock module, pointing at its beancount.plugins name", () => {
    expect(refusedPlugin("noduplicates")).toEqual({
      message: unknown("noduplicates"),
      hint: 'Did you mean "beancount.plugins.noduplicates"?',
    });
    expect(refusedPlugin("leafonly")?.hint).toBe(
      'Did you mean "beancount.plugins.leafonly"?',
    );
  });

  it("refuses the engine's own plugins in either spelling", () => {
    for (const name of [
      "beancount.plugins.rename_accounts",
      "rename_accounts",
      "beancount.plugins.effective_date",
      "effective_date",
      "beancount.plugins.box_accrual",
      "beancount.plugins.long_short",
      "beancount.plugins.document_discovery",
      "beancount.plugins.valuation",
      "beancount.plugins.gain_loss",
      "beancount.plugins.auto_tag",
      "generate_base_ccy_prices",
      "rx_txn_plugin",
      "beancount.plugins.forecast",
      // 0.25 runs the first two natively under their bare names (w6/m14).
      "check_option_assignment",
      "beancount.plugins.check_option_assignment",
      "check_option_expiry",
      "beancount.plugins.check_option_expiry",
      "option_symbol",
      "beancount.plugins.option_symbol",
    ]) {
      expect(refusedPlugin(name)?.message).toBe(unknown(name));
    }
  });

  it("refuses Beancount 2 modules that 3.2.3 no longer ships", () => {
    for (const module of [
      "divert_expenses",
      "mark_unverified",
      "split_expenses",
      "tag_pending",
      "valid_commodities",
      "zerosum",
    ]) {
      const name = `beancount.plugins.${module}`;
      expect(refusedPlugin(name)?.message).toBe(unknown(name));
    }
  });

  // w5/1186: Beancount 3 removed unrealized; the bare name is the same plugin.
  it("keeps unrealized's own message in both spellings", () => {
    for (const name of ["beancount.plugins.unrealized", "unrealized"]) {
      const refused = refusedPlugin(name);
      expect(refused?.message).toBe(
        `Unavailable plugin "${name}" in Beancount 3`,
      );
      expect(refused?.hint).toContain("At Market Value");
    }
  });

  // w31-routine/173: the engine ran a native plugin chosen by a dotted path's last
  // segment; stock cannot import any of these modules.
  it("refuses any other module path, whatever its last segment", () => {
    for (const name of [
      "foo.rename_accounts",
      "beancount_reds_plugins.effective_date.effective_date",
      "beancount_reds_plugins.capital_gains_classifier.long_short",
      "foo.noduplicates",
      "foo.unrealized",
      "my_plugins.rules",
      "beancount.plugins.auto_accounts.extra",
    ]) {
      expect(refusedPlugin(name)).toEqual({
        message: unknown(name),
        hint: expect.stringContaining(`Remove the plugin line for "${name}"`),
      });
    }
  });

  // w31-routine/371: Beancount's own steps, which a raw-mode ledger names to run.
  it("leaves Beancount's own documents, pad and balance steps alone", () => {
    for (const name of [
      "beancount.ops.documents",
      "beancount.ops.pad",
      "beancount.ops.balance",
    ]) {
      expect(refusedPlugin(name)).toBeNull();
    }
    expect(refusedPlugin("beancount.ops.pads")).toEqual({
      message: unknown("beancount.ops.pads"),
      hint: 'Did you mean "beancount.ops.pad"?',
    });
  });

  it("points a misspelled package at the shipped module it is near", () => {
    expect(refusedPlugin("beancount.plugin.noduplicates")).toEqual({
      message: unknown("beancount.plugin.noduplicates"),
      hint: 'Did you mean "beancount.plugins.noduplicates"?',
    });
    expect(refusedPlugin("beancount.plugins.leafonly.")?.hint).toBe(
      'Did you mean "beancount.plugins.leafonly"?',
    );
  });

  it("leaves the 18 shipped modules and fava plugins alone", () => {
    for (const module of [
      "auto",
      "auto_accounts",
      "check_average_cost",
      "check_closing",
      "check_commodity",
      "check_drained",
      "close_tree",
      "coherent_cost",
      "commodity_attr",
      "currency_accounts",
      "implicit_prices",
      "leafonly",
      "noduplicates",
      "nounused",
      "onecommodity",
      "pedantic",
      "sellgains",
      "unique_prices",
    ]) {
      expect(refusedPlugin(`beancount.plugins.${module}`)).toBeNull();
    }
    expect(refusedPlugin("fava.plugins.link_documents")).toBeNull();
    expect(refusedPlugin("fava.plugins.qa_unknown")).toBeNull();
  });
});
