type AirtableRecord = {
  id: string;
  fields: Record<string, any>;
};

export interface ProductLookupParams {
  query?: string;
  id?: string;
  limit?: number;
  view?: string;
}

export interface ProductInfo {
  id: string;
  name?: string;
  model?: string;
  displayName?: string;
  tonnage?: string | number;
  year?: string | number;
  condition?: string;
  availability?: string;
  blurb?: string;
  features?: string;
  url?: string;
  mediaUrl?: string;
  priceNote?: string;
}

class AirtableService {
  private baseId = process.env.AIRTABLE_BASE_ID;
  private apiKey = process.env.AIRTABLE_API_KEY;
  private productsTable = process.env.AIRTABLE_PRODUCTS_TABLE || "Products";
  private productsView = process.env.AIRTABLE_PRODUCTS_VIEW;
  private apiBase = "https://api.airtable.com/v0";

  private ensureConfig() {
    if (!this.baseId || !this.apiKey) {
      throw new Error(
        "Airtable is not configured. Please set AIRTABLE_BASE_ID and AIRTABLE_API_KEY.",
      );
    }
  }

  private escapeFormulaValue(value: string): string {
    return value.replace(/"/g, '\\"');
  }

  private buildFilter(search: string): string {
    const safe = this.escapeFormulaValue(search.toLowerCase());
    return `FIND("${safe}", LOWER({Display name}&" "&{Name}&" "&{Model}&" "&{Category}&" "&{SKU}))`;
  }

  private async fetchJson(path: string, params?: Record<string, string>) {
    this.ensureConfig();
    const url = new URL(`${this.apiBase}/${this.baseId}/${path}`);
    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.append(key, value);
      }
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(
        `Airtable request failed (${res.status} ${res.statusText}): ${body}`,
      );
    }

    return res.json();
  }

  private normalize(record: AirtableRecord): ProductInfo {
    const fields = record.fields || {};
    const attachments =
      (fields["Media"] as any[]) ||
      (fields["Images"] as any[]) ||
      (fields["Photos"] as any[]);
    const firstAttachment =
      Array.isArray(attachments) && attachments.length > 0
        ? attachments[0]
        : undefined;

    const mediaUrl =
      firstAttachment?.url ||
      fields["Media URL"] ||
      fields["Image URL"] ||
      fields["Hero Image URL"];

    const features = Array.isArray(fields["Features"])
      ? fields["Features"].join(", ")
      : fields["Features"] ||
        fields["Key features"] ||
        fields["Highlights"] ||
        undefined;

    return {
      id: record.id,
      name: fields["Name"],
      model: fields["Model"],
      displayName: fields["Display name"] || fields["Name"] || fields["Model"],
      tonnage: fields["Tonnage"] || fields["Weight"] || fields["Weight (tonnes)"],
      year: fields["Year"],
      condition: fields["Condition"] || fields["Status"] || fields["Type"],
      availability: fields["Availability"] || fields["Stock status"],
      blurb:
        fields["Short blurb"] ||
        fields["Blurb"] ||
        fields["Description"] ||
        fields["Summary"],
      features,
      url: fields["URL"] || fields["Link"] || fields["Product URL"],
      mediaUrl,
      priceNote: fields["Price note"] || fields["Pricing"] || fields["Price"],
    };
  }

  async getProductInfo(params: ProductLookupParams): Promise<ProductInfo[]> {
    const { id, query, limit = 3, view } = params;
    const table = this.productsTable;
    const viewName = view || this.productsView;

    if (id) {
      const data = await this.fetchJson(`${encodeURIComponent(table)}/${id}`);
      if (!data) return [];
      return [this.normalize(data as AirtableRecord)];
    }

    if (!query || !query.trim()) {
      throw new Error("Please provide a product name or ID to look up.");
    }

    const filterByFormula = this.buildFilter(query.trim());
    const searchParams: Record<string, string> = {
      maxRecords: String(limit),
      filterByFormula,
    };
    if (viewName) {
      searchParams.view = viewName;
    }

    const data = await this.fetchJson(encodeURIComponent(table), searchParams);
    let records = (data.records as AirtableRecord[]) || [];

    // Fallback: if no match, return the first few records to avoid empty responses
    if (records.length === 0) {
      const fallbackParams: Record<string, string> = {
        maxRecords: String(limit),
      };
      if (viewName) {
        fallbackParams.view = viewName;
      }
      const fallback = await this.fetchJson(encodeURIComponent(table), fallbackParams);
      records = (fallback.records as AirtableRecord[]) || [];
    }

    return records.map((rec) => this.normalize(rec));
  }
}

export const airtableService = new AirtableService();
