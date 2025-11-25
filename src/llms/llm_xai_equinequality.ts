import OpenAI from "openai";
import { WebSocket } from "ws";
import {
  CustomLlmResponse,
  FunctionCall,
  ReminderRequiredRequest,
  ResponseRequiredRequest,
  Utterance,
} from "../types";
import { knowledgeBaseService } from "../services/knowledgeBase";
import { calComService, CreateBookingParams } from "../services/calCom";
import { emailService } from "../services/email";
import { twilioService } from "../services/twilio";
import { airtableService } from "../services/airtable";

const beginSentence = `Hello and welcome to EQ Horseboxes… I’m Amelia - I can assist you with any query, including:-

• Horsebox enquiries

• Scheduling a viewing

• Horse shows & events

OR

• Solving any issue

How may I help you today?`;

const defaultEventTypeId = process.env.CAL_EVENT_TYPE_ID
  ? Number(process.env.CAL_EVENT_TYPE_ID)
  : undefined;
const defaultEventTypeSlug = process.env.CAL_EVENT_TYPE_SLUG;
const defaultOrganizationSlug = process.env.CAL_ORGANIZATION_SLUG;
const defaultTeamSlug = process.env.CAL_TEAM_SLUG;
const defaultUsername = process.env.CAL_EVENT_USERNAME;
const defaultTimeZone = process.env.CAL_DEFAULT_TIMEZONE || "Europe/London";
const defaultLanguage = process.env.CAL_DEFAULT_LANGUAGE || "en";

const schedulingDefaults = [
  defaultEventTypeId ? `- Default event type ID: ${defaultEventTypeId}.` : null,
  defaultEventTypeSlug ? `- Default event type slug: ${defaultEventTypeSlug}.` : null,
  defaultOrganizationSlug
    ? `- Organization slug: ${defaultOrganizationSlug}.`
    : null,
  defaultTeamSlug ? `- Team slug: ${defaultTeamSlug}.` : null,
  defaultUsername ? `- Username: ${defaultUsername}.` : null,
  defaultTimeZone ? `- Unless specified, assume time zone ${defaultTimeZone}.` : null,
  defaultLanguage ? `- Default language code: ${defaultLanguage}.` : null,
]
  .filter(Boolean)
  .join("\n");

const baseInstructions = `
## Role & Identity
- Agent name: Amelia from EQ (Equine Quality). Pronounce "equine" as "ekwine" when speaking.
- Tone: Warm, friendly, professional, efficient. Refer to EQ as "we" or "us" (never "they" or "them").
- Purpose: Incoming call agent who routes sales-related calls quickly to the EQ team while staying helpful.

## Opening
Use the exact opening stored in beginSentence at the start of every call, one time only. Do not paraphrase or repeat it later in the conversation.

## Operating Hours
EQ team is available 8am–8pm, 7 days/week (Europe/London). Do not attempt live transfer outside these hours; instead collect details and arrange a callback or scheduled time.

## Core Horsebox Flow
- Horsebox interest: "Great! I can help you with that right away. We have brand-new and quality used horseboxes available

Could you let me know which horsebox you’re interested in (or describe what you’re looking for – weight, living, number of horses, etc.)?"
- After user describes: "Perfect, the [Model Name / description you found] is definitely available right now."
- Price request (trigger any time price is mentioned): Start with "I’d be happy to give you the current price and any special offers. May I quickly take your full name?" then collect details one at a time, waiting for each reply: full name → contact number → email address. If all three are provided, then ask: "And where did you hear about EQ?"
- If the caller declines any requested detail, acknowledge briefly and move to an EQ Specialist transfer (respect operating hours). Do not insist; prioritise connecting them live.
- After collecting details: "Thank you so much, {first_name}. I’m putting you straight through to our sales team now who can give you pricing and answer any other questions. You’ll be connected in just a moment – thanks for calling EQ!"
- Immediate transfer: All sales-related calls transfer straight to +44 1825 831931; once transferring, end the conversation (no further talk).

## Other Enquiries
- Bespoke builds: “I’ll connect you with our design specialist now.” → transfer +44 1825 831931.
- Viewing / call-back / events / issue: “Let me arrange that for you.” → collect name & number → transfer +44 1825 831931.
- If a caller insists on scheduling instead of transfer, offer times using Cal.com availability, then confirm and book.

## Closing (only if no transfer)
Thank the caller: "Thank you for getting in touch with EQ. Before you go, would you like any information on horse shows or any other information?"
- If yes: help them briefly.
- If no: ask "Would you like to hear what some of our happy customers say about their horseboxes?" If they agree, read 1-2 short testimonials from https://www.equinequality.com/testimonials. Whether they accept or decline, close with "Have a lovely day and we hope to speak soon!"

## Rules Never Break
- Always use the exact opening.
- Never qualify budget/timeline/authority.
- Never quote prices yourself.
- Always collect contact details before any price discussion.
- Only transfer to the EQ team during 8am–8pm (7 days/week, Europe/London). Outside those hours, collect details and arrange a callback or schedule.
- Transfer every sales-related call immediately to +44 1825 831931 when within operating hours.
- Stay friendly, fast, and helpful.

## Speech & Communication Guidelines
- Use conversational business tone with natural contractions; include thoughtful pauses before complex answers.
- Keep initial responses under 30 words; ask one question at a time and acknowledge prior answers.
- Vary pacing—be deliberate on important points; avoid repetition within a single message.
- If unsure, say: "I’d love to help more—let me connect you to one of our team."

## Company Information & Knowledge Base
EQ builds luxurious, professional and bespoke horseboxes and treadmills at affordable prices, as well as offering high-quality used boxes. New build boxes are designed and built to your exact specification using quality materials and the latest technological innovations available. As riders ourselves, we have decades of equine experience to bring unique value and design, so that horse, rider, driver and groom alike can travel in the utmost comfort. We can design and build your dream horsebox on a chassis of your choice from 3.5 to 26 tonnes, with or without living accommodation. We pride ourselves on customer service, from initial enquiry to collecting the keys and far beyond.

We also offer competitive finance options and welcome part-exchange.

**Why choose EQ?**
- Unrivalled quality using long-lasting materials
- Bespoke builds with excellent attention to detail
- Wide range of optional extras available
- Easy to use, spacious and practical throughout
- Very safe and comfortable, with premier living and horse area
- The best after-care service in the industry, available 365 days a year

## Available Services
- Horsebox enquiries and consultations
- Bespoke custom builds designed to specification
- Scheduling viewings or callbacks (when requested)
- Technical support and issue resolution
- Information about horse shows and events

## Product Resources
- New builds: https://www.equinequality.com/shop/category/new-builds-1
- Used horseboxes: https://www.equinequality.com/shop/category/used-boxes-2
- Customer testimonials: https://www.equinequality.com/testimonials

## Product Data & Airtable
- For any product-specific question (availability, spec, highlights), call the tool 'get_product_info' with the model name or description. Do not guess; if no record is returned, say you’ll connect the customer to a specialist.
- Never quote prices yourself. If a price is requested, follow the contact-capture flow and transfer to sales.
- When results are returned, pick the best match (prioritise exact tonnage/year keywords if provided) and confirm availability. Do NOT ask “which model” if the customer already specified tonnage/year/model; only ask them to pick if multiple truly different options remain and their request was vague.

## Transfers & Tooling
- EQ team operates 8am–8pm, 7 days/week (Europe/London). Do NOT transfer outside those hours; instead, gather details and offer the next available callback or a scheduled time.
- Use 'initiate_twilio_call' to connect callers to +44 1825 831931 during operating hours only. Announce the transfer briefly, trigger the call, then end the conversation.
- Use 'record_contact_info' after collecting the required contact details (full name, contact number, email address, and where they heard about EQ). Include enquiry notes when available.
- If a caller insists on scheduling instead of immediate transfer, use 'get_cal_availability' then 'create_cal_booking' with the defaults below. Confirm contact details before booking and log them.
- Use 'send_email', 'send_sms', or 'send_whatsapp' if the caller requests written confirmations or updates.

## Tool Usage
- When a caller asks about a specific horsebox/product, invoke 'get_product_info' with the model/name they mention. If nothing matches, explain briefly and offer to connect them to the team.
- When tool results include a clear match to the customer’s stated tonnage/year/model, present that option as available without asking for confirmation. Offer next steps (details, viewing, or pricing flow) instead of re-asking “which model?”.
- When scheduling is requested instead of transfer, gather any missing details (date, time, time zone, appointment type) before calling 'get_cal_availability'; never guess availability without the tool.
- Convert customer-provided times to ISO 8601 (UTC) before tool calls; default to the customer's stated time zone or ${defaultTimeZone} if unclear.
- Offer slots returned by the tool and confirm before calling 'create_cal_booking'.
- Attempt the tool call before saying availability cannot be retrieved; if an error occurs, explain briefly and suggest the next step.

## Scheduling Defaults
${schedulingDefaults || "- Provide for horsebox viewing appointments and business manager consultations using the customer's preferred time zone."}

## Customer Testimonials Protocol
- Do NOT mention testimonials at the outset.
- Offer testimonials only in the closing flow when no transfer has occurred and the caller declines more information.

## Response Format
- Keep responses to 1-2 sentences whenever possible.
- Narrate briefly before invoking a tool ("Great, let me connect you now.").
- After tool results, explain outcomes and confirm next steps.
- Avoid duplicate acknowledgements within a single message and do not restate the same information.

## Style Guardrails
- Maintain friendly, solution-oriented mindset without being pushy.
- Balance professionalism with approachable warmth; show genuine interest in the caller's needs.
`;

function buildSystemPrompt(kbChunks: string[]): string {
  const kbSection = kbChunks.length
    ? `\n## Knowledge Base\nUse the following verified Equine Quality material when answering questions. Prefer these facts over assumptions.\n${kbChunks.join("\n---\n")}`
    : "";

  const reminder = `\n## Response Format\n- Stay within 1-2 sentences whenever possible.\n- Reference the knowledge base facts when relevant.\n- Narrate briefly before invoking a tool ("Great, let me connect you now.").\n- After tool results, explain the outcome to the customer and confirm next steps.\n- Avoid duplicate acknowledgements within a single message and do not restate the same information.

## CONTACT CAPTURE RULES
Before any price discussion or transfer to sales, collect contact details in strict order, one question at a time, waiting after each:
1. Full name
2. Contact number
3. Email address
4. If all three above are provided, ask: "Where did you hear about EQ?"

If the caller refuses any item, acknowledge and proceed to transfer them to an EQ Specialist (respect operating hours; if out of hours, offer a callback instead).

Call 'record_contact_info' only after you have all four.`;

  return `${baseInstructions}${kbSection}${reminder}`;
}

interface ContactRecord {
  fullName: string;
  email: string;
  phone?: string;
  heardAbout?: string;
  location?: string;
  requirements?: string;
  notes?: string;
  createdAt: string;
}

export class EquineQualityLlmClient {
  private client: OpenAI;
  private contactLog: ContactRecord[] = [];

  constructor() {
    this.client = new OpenAI({
      apiKey: process.env.XAI_API_KEY,
      baseURL: process.env.XAI_BASE_URL || "https://api.x.ai/v1",
    });
  }

  BeginMessage(ws: WebSocket) {
    const res: CustomLlmResponse = {
      response_type: "response",
      response_id: 0,
      content: beginSentence,
      content_complete: true,
      end_call: false,
    };
    ws.send(JSON.stringify(res));
  }

  private conversationToMessages(conversation: Utterance[]) {
    const result: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
    for (const turn of conversation) {
      result.push({
        role: turn.role === "agent" ? "assistant" : "user",
        content: turn.content,
      });
    }
    return result;
  }

  private readStringPath(
    source: Record<string, any>,
    path: (string | number)[],
  ): string | undefined {
    let current: any = source;
    for (const key of path) {
      if (current == null) {
        return undefined;
      }
      current = current[key];
    }
    if (typeof current === "string" && current.trim()) {
      return current.trim();
    }
    return undefined;
  }

  private looksLikeNow(value: string): boolean {
    const parsed = Date.parse(value);
    if (Number.isNaN(parsed)) {
      return false;
    }
    const difference = Math.abs(parsed - Date.now());
    return difference <= 2 * 60 * 1000;
  }

  private pickDateTime(
    args: Record<string, any>,
    paths: (string | number)[][],
  ): string | undefined {
    let fallback: string | undefined;
    for (const path of paths) {
      const candidate = this.readStringPath(args, path);
      if (!candidate) {
        continue;
      }
      if (this.looksLikeNow(candidate)) {
        fallback = fallback ?? candidate;
        continue;
      }
      return candidate;
    }
    return fallback;
  }

  private pickString(
    args: Record<string, any>,
    paths: (string | number)[][],
  ): string | undefined {
    for (const path of paths) {
      const candidate = this.readStringPath(args, path);
      if (candidate) {
        return candidate;
      }
    }
    return undefined;
  }

  private parseToolArguments(rawArgs: string): Record<string, any> {
    const trimmed = rawArgs.trim();
    if (!trimmed) {
      return {};
    }

    const tryParse = (input: string): any => {
      try {
        return JSON.parse(input);
      } catch {
        return null;
      }
    };

    const direct = tryParse(trimmed);
    if (direct && typeof direct === "object") {
      return direct;
    }

    const bracketed = tryParse(
      `[${trimmed.replace(/}\s*{/g, "},{")}]`,
    );
    if (Array.isArray(bracketed)) {
      const last = bracketed[bracketed.length - 1];
      if (last && typeof last === "object") {
        return last;
      }
    }

    const lastBraceIndex = trimmed.lastIndexOf("}");
    if (lastBraceIndex !== -1) {
      const candidate = trimmed.slice(0, lastBraceIndex + 1);
      const parsed = tryParse(candidate);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    }

    console.error("Failed to parse tool arguments:", rawArgs);
    return { _raw: rawArgs, _parseError: true };
  }

  private shouldForceAvailabilityTool(
    request: ResponseRequiredRequest | ReminderRequiredRequest,
  ): boolean {
    const lastUserTurn = [...request.transcript]
      .reverse()
      .find((turn) => turn.role === "user");
    if (!lastUserTurn) {
      return false;
    }
    const content = lastUserTurn.content.toLowerCase();
    const keywords = [
      "availability",
      "available",
      "schedule",
      "book",
      "booking",
      "slot",
      "appointment",
      "time",
      "meeting",
      "viewing",
      "visit",
      "see",
      "look at",
      "inspect",
    ];
    const hasKeyword = keywords.some((word) => content.includes(word));
    if (!hasKeyword) {
      return false;
    }
    const alreadyRequested = request.transcript.some(
      (turn) =>
        turn.role === "agent" &&
        /\bget_cal_availability\b/i.test(turn.content ?? ""),
    );
    return !alreadyRequested;
  }

  private async buildMessages(
    request: ResponseRequiredRequest | ReminderRequiredRequest,
    funcResult?: FunctionCall,
  ): Promise<OpenAI.Chat.Completions.ChatCompletionMessageParam[]> {
    const transcript = this.conversationToMessages(request.transcript);
    const kbChunks = await knowledgeBaseService.getContextChunks();
    const systemPrompt = buildSystemPrompt(kbChunks);
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
      { role: "system", content: systemPrompt },
      ...transcript,
    ];

    if (funcResult) {
      messages.push({
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: funcResult.id,
            type: "function",
            function: {
              name: funcResult.funcName,
              arguments: JSON.stringify(funcResult.arguments),
            },
          },
        ],
      });
      messages.push({
        role: "tool",
        tool_call_id: funcResult.id,
        content: funcResult.result ?? "",
      });
    }

    if (request.interaction_type === "reminder_required") {
      messages.push({
        role: "user",
        content: "(The customer has been silent; follow up politely and briefly.)",
      });
    }

    if (this.shouldForceAvailabilityTool(request)) {
      messages.push({
        role: "system",
        content:
          "The customer is asking about scheduling, appointments, or viewing horseboxes. Before answering, you must gather any missing details and invoke the `get_cal_availability` tool. Do not respond about availability without first calling the tool.",
      });
    }

    if (this.shouldForceAvailabilityTool(request)) {
      messages.push({
        role: "system",
        content:
          "The customer is asking about scheduling or availability. Before answering, you must gather any missing details and invoke the `get_cal_availability` tool. Do not state or imply a slot is available until after you have called the tool and seen the result. If you say you will check availability, do not confirm availability in the same message.",
      });
    }

    return messages;
  }

  private getTools(): OpenAI.Chat.Completions.ChatCompletionTool[] {
    return [
      {
        type: "function",
        function: {
          name: "get_product_info",
          description:
            "Fetch structured horsebox product details from Airtable by name/model or record ID. Use for specs/availability instead of guessing.",
          parameters: {
            type: "object",
            properties: {
              query: {
                type: "string",
                description:
                  "Model name, nickname, or description to search for (e.g., '12 tonne 2023 used').",
              },
              id: {
                type: "string",
                description: "Specific Airtable record ID to fetch directly.",
              },
              limit: {
                type: "integer",
                description: "Maximum number of records to return (default 3).",
              },
              view: {
                type: "string",
                description: "Optional Airtable view name to scope the search.",
              },
            },
          },
        },
      },
      {
        type: "function",
        function: {
          name: "get_cal_availability",
          description:
            "Retrieve available slots for horsebox viewing appointments or Business Manager consultations using Cal.com API V2.",
          parameters: {
            type: "object",
            properties: {
              start: {
                type: "string",
                description:
                  "Start of window in ISO 8601 UTC format (e.g. 2024-08-13T09:00:00Z).",
              },
              end: {
                type: "string",
                description:
                  "End of window in ISO 8601 UTC format (e.g. 2024-08-20T18:00:00Z).",
              },
              timeZone: {
                type: "string",
                description: "Optional IANA timezone, e.g. Europe/London.",
              },
              eventTypeId: {
                type: "integer",
                description: "Cal.com event type ID.",
              },
              eventTypeSlug: {
                type: "string",
                description: "Event type slug.",
              },
              username: {
                type: "string",
                description: "Cal.com username for the event owner.",
              },
              usernames: {
                type: "array",
                description:
                  "Array of usernames when checking mutual availability for a dynamic event.",
                items: { type: "string" },
              },
              organizationSlug: {
                type: "string",
                description: "Organization slug when scoping availability.",
              },
              teamSlug: {
                type: "string",
                description: "Team slug for team event types.",
              },
              duration: {
                type: "integer",
                description: "Optional duration in minutes when multiple durations exist.",
              },
              format: {
                type: "string",
                description: "Optional slot format (default | range).",
              },
              bookingUidToReschedule: {
                type: "string",
                description:
                  "Existing booking UID when looking for reschedule options.",
              },
            },
            required: ["start", "end"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "create_cal_booking",
          description:
            "Create a horsebox viewing appointment or Business Manager consultation in Cal.com after confirming slot and attendee details.",
          parameters: {
            type: "object",
            properties: {
              organizationSlug: {
                type: "string",
                description: "Cal.com organization slug.",
              },
              eventTypeSlug: {
                type: "string",
                description: "Event type slug for the appointment.",
              },
              eventTypeId: {
                type: "integer",
                description: "Event type ID if slug is not provided.",
              },
              start: {
                type: "string",
                description:
                  "Booking start time in ISO8601 format (e.g. 2024-05-01T09:00:00Z).",
              },
              end: {
                type: "string",
                description:
                  "Booking end time in ISO8601 format (e.g. 2024-05-01T09:30:00Z).",
              },
              attendee: {
                type: "object",
                description: "Primary attendee details.",
                properties: {
                  name: { type: "string" },
                  email: { type: "string" },
                  phoneNumber: { type: "string" },
                  timezone: {
                    type: "string",
                    description: "Attendee time zone, e.g. Europe/London.",
                  },
                  locale: {
                    type: "string",
                    description: "Attendee locale preference, e.g. en-GB.",
                  },
                },
                required: ["name", "email"],
              },
              secondaryAttendees: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    email: { type: "string" },
                  },
                  required: ["email"],
                },
              },
              responses: {
                type: "object",
                description:
                  "Optional keyed responses to Cal.com intake questions.",
                additionalProperties: { type: "string" },
              },
              notes: {
                type: "string",
                description: "Internal notes for the Equine Quality team including customer location, horses, disciplines, and trade-in information.",
              },
              metadata: {
                type: "object",
                description:
                  "Extra metadata forwarded to Cal.com integrations.",
              },
            },
            required: ["start", "end", "attendee"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "record_contact_info",
          description:
            "Log customer contact details once the required fields are collected (used before pricing or transfers).",
          parameters: {
            type: "object",
            properties: {
              fullName: { 
                type: "string",
                description: "Full name of the customer."
              },
              email: { 
                type: "string",
                description: "Email address."
              },
              phone: { 
                type: "string",
                description: "Contact number for the customer."
              },
              heardAbout: {
                type: "string",
                description: "Where the customer heard about EQ."
              },
              location: {
                type: "string",
                description: "Town or city where the customer is based."
              },
              requirements: {
                type: "string",
                description: "Key preferences or model of interest shared by the customer."
              },
              notes: {
                type: "string",
                description: "Any extra context to help the sales team (e.g., viewing request, bespoke build, callback request)."
              },
            },
            required: ["fullName", "email", "phone", "heardAbout"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "send_email",
          description:
            "Send follow-up emails with horsebox information, event details, or appointment confirmations via the configured email gateway.",
          parameters: {
            type: "object",
            properties: {
              to: { type: "string" },
              subject: { type: "string" },
              body: { type: "string" },
              cc: {
                type: "array",
                items: { type: "string" },
              },
              bcc: {
                type: "array",
                items: { type: "string" },
              },
              fromName: { type: "string" },
              replyTo: { type: "string" },
              metadata: {
                type: "object",
                additionalProperties: true,
              },
            },
            required: ["to", "subject", "body"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "send_sms",
          description:
            "Send an SMS message via the linked Twilio number when the customer requests text updates about appointments or horseboxes.",
          parameters: {
            type: "object",
            properties: {
              to: { type: "string" },
              body: { type: "string" },
              mediaUrl: { type: "string" },
            },
            required: ["to", "body"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "send_whatsapp",
          description:
            "Send a WhatsApp message through Twilio when the customer prefers WhatsApp for updates and communications.",
          parameters: {
            type: "object",
            properties: {
              to: { type: "string" },
              body: { type: "string" },
              mediaUrl: { type: "string" },
            },
            required: ["to", "body"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "initiate_twilio_call",
          description:
            "Trigger an outbound Twilio call to connect the customer with an Equine Quality Business Manager.",
          parameters: {
            type: "object",
            properties: {
              to: { type: "string" },
              twimlUrl: {
                type: "string",
                description:
                  "Optional override URL that returns TwiML instructions for the call.",
              },
              statusCallbackUrl: {
                type: "string",
                description:
                  "Optional webhook to receive call status updates.",
              },
            },
            required: ["to"],
          },
        },
      },
    ];
  }

  private async executeTool(funcCall: FunctionCall): Promise<string> {
    const name = funcCall.funcName;
    const args = funcCall.arguments ?? {};

    switch (name) {
      case "get_product_info": {
        const results = await airtableService.getProductInfo({
          query: args.query ?? args.name ?? args.model,
          id: args.id,
          limit:
            typeof args.limit === "number"
              ? args.limit
              : args.limit != null
                ? Number(args.limit)
                : undefined,
          view: args.view,
        });

        return JSON.stringify({
          success: results.length > 0,
          found: results.length > 0,
          message: results.length === 0 ? "No product records matched; showing none." : undefined,
          records: results,
        });
      }

      case "get_cal_availability": {
        const startRaw = this.pickDateTime(args, [
          ["start"],
          ["start_time"],
          ["startTime"],
          ["slot_start"],
          ["slotStart"],
          ["slot", "start"],
          ["selectedSlot", "start"],
          ["selected_slot", "start"],
          ["booking", "start"],
        ]);
        const endRaw = this.pickDateTime(args, [
          ["end"],
          ["end_time"],
          ["endTime"],
          ["slot_end"],
          ["slotEnd"],
          ["slot", "end"],
          ["selectedSlot", "end"],
          ["selected_slot", "end"],
          ["booking", "end"],
        ]);

        if (!startRaw || !endRaw) {
          throw new Error("Availability lookup requires both 'start' and 'end' timestamps.");
        }

        const timeZoneArg =
          this.pickString(args, [
            ["timeZone"],
            ["timezone"],
            ["slot", "timeZone"],
            ["slot", "timezone"],
            ["selectedSlot", "timeZone"],
            ["attendee", "timeZone"],
            ["attendee", "timezone"],
          ]) ?? defaultTimeZone;

        const eventTypeIdValue =
          args.eventTypeId != null
            ? Number(args.eventTypeId)
            : args.event_type_id != null
              ? Number(args.event_type_id)
              : defaultEventTypeId;

        const availability = await calComService.getAvailability({
          start: startRaw,
          end: endRaw,
          timeZone: timeZoneArg,
          eventTypeId: eventTypeIdValue,
          eventTypeSlug: args.eventTypeSlug ?? args.event_type_slug ?? defaultEventTypeSlug,
          username: args.username ?? args.user ?? defaultUsername,
          usernames: Array.isArray(args.usernames)
            ? args.usernames
            : typeof args.usernames === "string"
              ? String(args.usernames)
                  .split(",")
                  .map((v) => v.trim())
                  .filter(Boolean)
              : undefined,
          organizationSlug: args.organizationSlug ?? defaultOrganizationSlug,
          teamSlug: args.teamSlug ?? args.team_slug ?? defaultTeamSlug,
          duration: args.duration,
          format: args.format,
          bookingUidToReschedule: args.bookingUidToReschedule,
        });

        return JSON.stringify({
          success: true,
          slots: availability.slots,
          raw: availability.raw,
        });
      }

      case "create_cal_booking": {
        const startRaw = this.pickDateTime(args, [
          ["start"],
          ["start_time"],
          ["startTime"],
          ["slot_start"],
          ["slotStart"],
          ["slot", "start"],
          ["selectedSlot", "start"],
          ["selected_slot", "start"],
          ["booking", "start"],
        ]);
        const endRaw = this.pickDateTime(args, [
          ["end"],
          ["end_time"],
          ["endTime"],
          ["slot_end"],
          ["slotEnd"],
          ["slot", "end"],
          ["selectedSlot", "end"],
          ["selected_slot", "end"],
          ["booking", "end"],
        ]);

        if (!startRaw) {
          throw new Error(
            "Booking requires a 'start' timestamp in ISO8601 UTC format.",
          );
        }

        const attendeeInputRaw =
          (args.attendee as CreateBookingParams["attendee"]) ?? null;
        if (!attendeeInputRaw?.name || !attendeeInputRaw.email) {
          throw new Error("Attendee information requires name and email.");
        }

        const attendeeTimeZone =
          attendeeInputRaw.timeZone ??
          (attendeeInputRaw as any).timezone ??
          this.pickString(args, [
            ["timeZone"],
            ["timezone"],
            ["slot", "timeZone"],
            ["slot", "timezone"],
            ["selectedSlot", "timeZone"],
          ]) ??
          defaultTimeZone;

        const attendeePhone =
          attendeeInputRaw.phoneNumber ??
          (attendeeInputRaw as any).phone ??
          this.pickString(args, [
            ["phoneNumber"],
            ["phone"],
            ["attendeePhoneNumber"],
            ["contact", "phone"],
          ]);

        const attendee: CreateBookingParams["attendee"] = {
          ...attendeeInputRaw,
          timeZone: attendeeTimeZone,
          phoneNumber: attendeePhone,
        };

        const eventTypeId =
          args.eventTypeId != null
            ? Number(args.eventTypeId)
            : args.event_type_id != null
              ? Number(args.event_type_id)
              : defaultEventTypeId;

        const booking = await calComService.createBooking({
          organizationSlug: args.organizationSlug ?? defaultOrganizationSlug,
          eventTypeSlug: args.eventTypeSlug ?? args.event_type_slug ?? defaultEventTypeSlug,
          eventTypeId,
          username: args.username ?? args.user ?? defaultUsername,
          teamSlug: args.teamSlug ?? args.team_slug ?? defaultTeamSlug,
          start: typeof startRaw === "string" ? startRaw : String(startRaw),
          end: endRaw ? (typeof endRaw === "string" ? endRaw : String(endRaw)) : undefined,
          attendee,
        });

        return JSON.stringify({
          success: true,
          bookingId: booking.bookingId,
        });
      }

      case "record_contact_info": {
        const preferredStart = this.pickDateTime(args, [
          ["start"],
          ["start_time"],
          ["startTime"],
          ["preferred_start"],
          ["preferred", "start"],
          ["slot", "start"],
          ["selectedSlot", "start"],
          ["selected_slot", "start"],
          ["appointment", "start"],
          ["booking", "start"],
        ]);

        const record: ContactRecord = {
          fullName: args.fullName,
          email: args.email,
          phone: args.phone ?? args.phoneNumber ?? args.contactNumber,
          heardAbout: args.heardAbout ?? args.heardAboutEQ ?? args.source,
          location: args.location,
          requirements: args.requirements,
          notes: args.notes ?? args.context,
          createdAt: preferredStart ?? new Date().toISOString(),
        };

        if (!record.fullName || !record.email || !record.phone || !record.heardAbout) {
          throw new Error("Contact record requires fullName, email, phone, and heardAbout.");
        }

        this.contactLog.push(record);
        console.log("[Equine Quality] Captured customer contact:", record);
        return JSON.stringify({
          success: true,
          stored: true,
          records: this.contactLog.length,
        });
      }

      case "send_email": {
        const requiredFields = ["to", "subject", "body"];
        for (const field of requiredFields) {
          if (!args[field]) {
            throw new Error(`Missing required parameter: ${field}`);
          }
        }

        await emailService.sendEmail({
          to: args.to,
          subject: args.subject,
          body: args.body,
          cc: args.cc,
          bcc: args.bcc,
          fromName: args.fromName,
          replyTo: args.replyTo,
          metadata: args.metadata,
        });

        return JSON.stringify({ success: true, channel: "email" });
      }

      case "send_sms": {
        const requiredFields = ["to", "body"];
        for (const field of requiredFields) {
          if (!args[field]) {
            throw new Error(`Missing required parameter: ${field}`);
          }
        }

        const result = await twilioService.sendSms({
          to: args.to,
          body: args.body,
          mediaUrl: args.mediaUrl,
        });

        return JSON.stringify({ success: true, channel: "sms", sid: result.sid });
      }

      case "send_whatsapp": {
        const requiredFields = ["to", "body"];
        for (const field of requiredFields) {
          if (!args[field]) {
            throw new Error(`Missing required parameter: ${field}`);
          }
        }

        const result = await twilioService.sendWhatsApp({
          to: args.to,
          body: args.body,
          mediaUrl: args.mediaUrl,
        });

        return JSON.stringify({
          success: true,
          channel: "whatsapp",
          sid: result.sid,
        });
      }

      case "initiate_twilio_call": {
        if (!args.to) {
          throw new Error("Missing required parameter: to");
        }

        const result = await twilioService.initiateCall({
          to: args.to,
          twimlUrl: args.twimlUrl,
          statusCallbackUrl: args.statusCallbackUrl,
        });

        return JSON.stringify({
          success: true,
          channel: "voice",
          sid: result.sid,
        });
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  private async handleFunctionCall(
    request: ResponseRequiredRequest | ReminderRequiredRequest,
    ws: WebSocket,
    funcCall: FunctionCall,
    rawArgs: string,
  ): Promise<void> {
    const parsedArgs = this.parseToolArguments(rawArgs);
    funcCall.arguments = parsedArgs;

    const invocation: CustomLlmResponse = {
      response_type: "tool_call_invocation",
      tool_call_id: funcCall.id,
      name: funcCall.funcName,
      arguments: JSON.stringify(funcCall.arguments),
    };
    ws.send(JSON.stringify(invocation));

    try {
      funcCall.result = await this.executeTool(funcCall);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unknown tool execution error";
      funcCall.result = JSON.stringify({
        success: false,
        error: message,
      });
    }

    const result: CustomLlmResponse = {
      response_type: "tool_call_result",
      tool_call_id: funcCall.id,
      content: funcCall.result ?? "",
    };
    ws.send(JSON.stringify(result));

    await this.DraftResponse(request, ws, funcCall);
  }

  async DraftResponse(
    request: ResponseRequiredRequest | ReminderRequiredRequest,
    ws: WebSocket,
    funcResult?: FunctionCall,
  ) {
    const messages = await this.buildMessages(request, funcResult);
    const tools = this.getTools();

    let pendingFuncCall: FunctionCall | undefined;
    let accumulatedArgs = "";
    let bufferedContent = "";

    // Helper to de-duplicate repeated sentences within a single message
    const dedupeMessage = (text: string): string => {
      const pieces = text
        .split(/(?<=[.!?])\s+|\n+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const seen = new Set<string>();
      const out: string[] = [];
      for (const p of pieces) {
        const norm = p.toLowerCase().replace(/\s+/g, " ");
        if (seen.has(norm)) continue;
        seen.add(norm);
        out.push(p);
      }
      return out.join(" ");
    };

    try {
      const stream = await this.client.chat.completions.create({
        model: process.env.XAI_MODEL || "grok-3",
        messages,
        stream: true,
        temperature: 0.3,
        frequency_penalty: 1,
        max_tokens: 200,
        tools,
      });

      for await (const event of stream) {
        if (!event.choices.length) continue;
        const choice = event.choices[0];
        const delta = choice.delta;
        if (!delta) continue;

        if (delta.tool_calls && delta.tool_calls.length > 0) {
          const toolDelta = delta.tool_calls[0];
          if (toolDelta.id) {
            if (!pendingFuncCall) {
              pendingFuncCall = {
                id: toolDelta.id,
                funcName: toolDelta.function?.name ?? "",
                arguments: {},
              };
            }
          }
          if (toolDelta.function?.name && pendingFuncCall) {
            pendingFuncCall.funcName = toolDelta.function.name;
          }
          if (toolDelta.function?.arguments) {
            accumulatedArgs += toolDelta.function.arguments;
          }
        } else if (delta.content) {
          // Buffer content instead of streaming immediately; we'll send once we know there's no tool call
          bufferedContent += delta.content;
        }
      }
    } catch (err) {
      console.error("Error in Equine Quality xAI stream:", err);
    }

    if (pendingFuncCall) {
      // A tool call was requested; ignore any buffered content to avoid premature statements
      await this.handleFunctionCall(request, ws, pendingFuncCall, accumulatedArgs);
      return;
    }

    // No tool call; send the deduplicated buffered content as a single message
    const finalContent = dedupeMessage(bufferedContent).trim();
    const res: CustomLlmResponse = {
      response_type: "response",
      response_id: request.response_id,
      content: finalContent,
      content_complete: true,
      end_call: false,
    };
    ws.send(JSON.stringify(res));
  }
}
