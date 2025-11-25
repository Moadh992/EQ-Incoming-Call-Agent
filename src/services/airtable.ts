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
  yearRegistered?: string | number;
  yearBuilt?: string | number;
  condition?: string;
  availability?: string;
  blurb?: string;
  features?: string;
  url?: string;
  mediaUrl?: string;
  priceNote?: string;
  stalls?: string | number;
  sleeps?: string | number;
  popouts?: string | number;
  dimensions?: string;
  chassis?: string;
  livingArea?: string;
  horseArea?: string;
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
    const rawModel = fields["Model"] ?? fields["model"];
    const model = Array.isArray(rawModel) ? rawModel.join(" ") : rawModel;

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
      name: fields["Name"] || fields["displayName"],
      model,
      displayName:
        fields["displayName"] ||
        fields["Display name"] ||
        fields["Name"] ||
        fields["Model"] ||
        fields["model"],
      tonnage:
        fields["Tonnage"] ||
        fields["Weight"] ||
        fields["Weight (tonnes)"] ||
        fields["tonnage"],
      year: fields["Year"],
      yearRegistered: fields["Year Registered"],
      yearBuilt: fields["Year Built"],
      condition: fields["Condition"] || fields["Status"] || fields["Type"],
      availability:
        Array.isArray(fields["Availability"])
          ? fields["Availability"].join(", ")
          : fields["Availability"] ||
            fields["Stock status"] ||
            fields["availability"],
      blurb:
        fields["Short blurb"] ||
        fields["Blurb"] ||
        fields["Description"] ||
        fields["Summary"],
      features,
      url: fields["URL"] || fields["Link"] || fields["Product URL"],
      mediaUrl,
      priceNote: fields["Price note"] || fields["Pricing"] || fields["Price"],
      stalls: fields["Stalls"],
      sleeps: fields["Sleeps"],
      popouts: fields["Pop-outs"] ?? fields["Pop outs"] ?? fields["Popouts"],
      dimensions: fields["Dimensions (in metres)"] || fields["Dimensions"],
      chassis: fields["Chassis"],
      livingArea: fields["Living area"],
      horseArea: fields["Horse area"],
    };
  }

  async getProductInfo(params: ProductLookupParams): Promise<ProductInfo[]> {
    const { id, query, limit = 8, view } = params;
    const table = this.productsTable;
    const viewName = view || this.productsView;

    if (id) {
      const data = await this.fetchJson(`${encodeURIComponent(table)}/${id}`);
      if (!data) return [];
      return [this.normalize(data as AirtableRecord)];
    }

    const fetchParams: Record<string, string> = {
      maxRecords: "50",
    };
    if (viewName) {
      fetchParams.view = viewName;
    }

    // Fetch a batch without formula to avoid field-name errors, then rank locally.
    const data = await this.fetchJson(encodeURIComponent(table), fetchParams);
    const records = (data.records as AirtableRecord[]) || [];

    const normalized = records.map((rec) => this.normalize(rec));

    if (query && query.trim()) {
      const q = query.toLowerCase();
      const tokens = q.split(/[\s-]+/).filter(Boolean);
      const scoreRecord = (info: ProductInfo): number => {
        const haystack = [
          info.displayName,
          info.name,
          info.model,
          info.tonnage,
          info.availability,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        let score = 0;
        for (const t of tokens) {
          if (!t) continue;
          if (haystack.includes(t)) {
            score += t.match(/^\d+$/) ? 3 : 2;
          }
        }
        return score;
      };
      normalized.sort((a, b) => scoreRecord(b) - scoreRecord(a));
    }

    return normalized.slice(0, limit);
  }
}

export const airtableService = new AirtableService();
