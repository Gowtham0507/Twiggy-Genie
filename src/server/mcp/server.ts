import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { AuthenticatedUser } from "@/server/auth";
import { isDomainError } from "@/server/domain/errors";
import {
  addToCart,
  cancelOrder,
  getMenu,
  getOrder,
  listOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  viewCart,
} from "@/server/domain/service";

function formatErrorResult(err: unknown) {
  if (isDomainError(err)) {
    const payload = err.toJSON();
    return {
      isError: true as const,
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(payload),
        },
      ],
    };
  }
  const fallback = {
    code: "INTERNAL_ERROR",
    message: err instanceof Error ? err.message : "Unexpected error",
    next_step: "Retry the call or ask the user to try again.",
  };
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify(fallback) }],
  };
}

function formatSuccess<T extends Record<string, unknown>>(text: string, data: T) {
  return {
    content: [
      {
        type: "text" as const,
        text: `${text}\n${JSON.stringify(data)}`,
      },
    ],
    structuredContent: data,
  };
}

const DishSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  price: z.number(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  rating: z.number(),
  eta_minutes: z.number(),
});

const CartItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  spice_level: z.number(),
  allergens: z.array(z.string()),
});

const CartOutputSchema = z.object({
  items: z.array(CartItemSchema),
  total: z.number(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
      city: z.string(),
      cuisine: z.string(),
      is_open: z.boolean(),
      open_hours: z.string(),
    })
    .nullable(),
  eta_minutes: z.number().nullable(),
  active_constraints: z.object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    excluded_allergens: z.array(z.string()),
    max_total: z.number().nullable(),
    profile_budget: z.number().nullable(),
    allow_over_budget: z.boolean(),
  }),
  over_budget: z.boolean(),
  warnings: z.array(z.string()),
});

const OrderEventSchema = z.object({
  status: z.string(),
  message: z.string(),
  occurred_at: z.string(),
});

const OrderDetailSchema = z.object({
  order_id: z.string(),
  restaurant_id: z.string(),
  restaurant_name: z.string(),
  restaurant_cuisine: z.string().optional(),
  restaurant_lat: z.number().optional(),
  restaurant_lng: z.number().optional(),
  user_lat: z.number().optional(),
  user_lng: z.number().optional(),
  status: z.string(),
  total: z.number(),
  address: z.string(),
  eta_minutes: z.number(),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      unit_price: z.number(),
      quantity: z.number(),
      line_total: z.number(),
    }),
  ),
  events: z.array(OrderEventSchema),
});

export function buildTwiggyMcpServer(user: AuthenticatedUser): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants in the authenticated user's city and return up to 5 allowed matching dishes per restaurant (already filtered by the user's diet and allergens). Call this first to discover restaurant_ids and dish_ids. Supports dish names, cuisine names, restaurant names, and meal intents ('lunch'/'dinner' return main dishes; 'dessert' returns desserts). Never assume cuisine from a restaurant's name. If nothing matches, read empty_reason to explain which filter removed everything and suggest relaxing it.",
      inputSchema: z.object({
        query: z
          .string()
          .optional()
          .describe("Dish name, cuisine, restaurant name, or meal word (lunch, dinner, dessert)."),
        cuisine: z.string().optional().describe("Exact cuisine filter (e.g. South Indian, Chinese, Biryani)."),
        veg_only: z.boolean().optional().describe("Stricter filter to return only veg dishes."),
        max_price: z.number().int().nonnegative().optional().describe("Maximum dish price in INR."),
        min_rating: z.number().min(0).max(5).optional().describe("Minimum restaurant rating (0-5)."),
        max_eta_minutes: z.number().int().positive().optional().describe("Maximum delivery ETA in minutes."),
        min_spice: z.number().int().min(0).max(5).optional().describe("Minimum spice level (0-5; spicy = >= 3)."),
        max_spice: z.number().int().min(0).max(5).optional().describe("Maximum spice level (0-5)."),
        exclude_allergens: z
          .array(z.string())
          .optional()
          .describe("Additional allergens to exclude on top of the user's profile."),
        limit: z.number().int().min(1).max(20).optional().describe("Max restaurants to return (default 5)."),
      }),
      outputSchema: z.object({
        city: z.string(),
        total_matches: z.number(),
        page: z.number(),
        limit: z.number(),
        restaurants: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            city: z.string(),
            cuisine: z.string(),
            rating: z.number(),
            open_hours: z.string(),
            is_open: z.boolean(),
            price_band: z.number(),
            eta_minutes: z.number(),
            dishes: z.array(DishSummarySchema),
          }),
        ),
        empty_reason: z.string().optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const res = await searchRestaurants(user, args);
        const text =
          res.restaurants.length === 0
            ? res.empty_reason ?? `No matching restaurants in ${res.city}.`
            : `Found ${res.total_matches} matching restaurant(s) in ${res.city} (showing ${res.restaurants.length}).`;
        return formatSuccess(text, res);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Fetch the complete menu for a restaurant_id, marking every dish with allowed (true/false) and blocked_reasons based on the user's diet, allergens, city, and open status. Use this when the user names a specific restaurant, wants to swap a dish (e.g. something less spicy), or to verify whether a dish is safe. Never recommend or add dishes with allowed=false. On NOT_FOUND, confirm the restaurant_id with search_restaurants.",
      inputSchema: z.object({
        restaurant_id: z.string().min(1).describe("Restaurant ID (e.g. R001)."),
      }),
      outputSchema: z.object({
        restaurant: z.object({
          id: z.string(),
          name: z.string(),
          city: z.string(),
          cuisine: z.string(),
          rating: z.number(),
          open_hours: z.string(),
          is_open: z.boolean(),
          price_band: z.number(),
        }),
        effective_diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
        excluded_allergens: z.array(z.string()),
        dishes: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            veg_type: z.enum(["veg", "egg", "nonveg"]),
            jain_friendly: z.boolean(),
            spice_level: z.number(),
            allergens: z.array(z.string()),
            price: z.number(),
            prep_minutes: z.number(),
            rating: z.number(),
            eta_minutes: z.number(),
            allowed: z.boolean(),
            blocked_reasons: z.array(z.string()),
            warnings: z.array(z.string()).optional(),
          }),
        ),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ restaurant_id }) => {
      try {
        const res = await getMenu(user, restaurant_id);
        const allowedCount = res.dishes.filter((d) => d.allowed).length;
        return formatSuccess(
          `${res.restaurant.name} (${res.restaurant.id}, ${res.restaurant.cuisine}): ${allowedCount}/${res.dishes.length} dishes allowed for your profile.`,
          res,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add or Update Cart Item",
      description:
        "Add a dish (by dish_id) or change its quantity in the user's cart. Use mode='add' (default) to increment or mode='set' to set exact quantity (quantity=0 removes the item). All diet, allergen, city, open-status, restaurant, price, and budget guardrails are enforced server-side. On DIET_CONFLICT or ALLERGEN_CONFLICT: never bypass—explain why and offer a safe alternative. On RESTAURANT_CLOSED or OUT_OF_CITY: pick an open restaurant in the user's city. On DIFFERENT_RESTAURANT: ask the user before passing replace_cart=true. On OVER_REQUEST_CAP: respect the request cap and pick cheaper/fewer items. On OVER_BUDGET: ask the user explicitly before retrying with allow_over_budget=true.",
      inputSchema: z.object({
        dish_id: z.string().min(1).describe("Dish ID (e.g. D0001). Always use dish_id, not dish name."),
        quantity: z
          .number()
          .int()
          .min(0)
          .max(50)
          .optional()
          .describe("Integer quantity 0-50 (default 1; 0 with mode='set' removes the item)."),
        mode: z.enum(["add", "set"]).optional().describe("'add' adds to existing qty; 'set' replaces qty."),
        replace_cart: z
          .boolean()
          .optional()
          .describe("Set true only after user confirms switching to a different restaurant."),
        exclude_allergens: z
          .array(z.string())
          .optional()
          .describe("Additional allergens to lock on the cart (constraints only tighten)."),
        max_total: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Request spending cap in INR stored on the cart (cannot be raised later)."),
        allow_over_budget: z
          .boolean()
          .optional()
          .describe("Set true only after the user explicitly confirms exceeding their profile budget."),
      }),
      outputSchema: CartOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const cart = await addToCart(user, args);
        const text =
          cart.items.length === 0
            ? "Cart is now empty."
            : `Cart updated: ${cart.items.length} line item(s) from ${cart.restaurant?.name ?? "restaurant"}, total ₹${cart.total}, ETA ${cart.eta_minutes ?? "?"} min.`;
        return formatSuccess(text, cart);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "Return the authenticated user's current cart with server-computed item totals, restaurant info, delivery ETA, active diet/allergen/budget constraints, and warnings. Call this when the user asks what's in their cart or before making edits like 'make it two' or 'swap the paneer'.",
      inputSchema: z.object({}),
      outputSchema: CartOutputSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const cart = await viewCart(user);
        const text =
          cart.items.length === 0
            ? "Your cart is empty."
            : `Cart has ${cart.items.length} line item(s), total ₹${cart.total}, ETA ${cart.eta_minutes ?? "?"} min.`;
        return formatSuccess(text, cart);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Generate an order preview and a short-lived (5-minute) confirmation_id locked to the exact current cart contents. ALWAYS call this and show the items, total, delivery address, ETA, and any budget/high-value warnings to the user, then WAIT for the user's explicit 'yes' before calling place_order. Never call place_order without first showing this preview. On EMPTY_CART, add items first. On RESTAURANT_CLOSED or OUT_OF_CITY, inform the user and suggest alternatives.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        confirmation_id: z.string(),
        expires_at: z.string(),
        items: z.array(CartItemSchema),
        total: z.number(),
        address: z.string(),
        eta_minutes: z.number(),
        over_budget: z.boolean(),
        requires_second_confirmation: z.boolean(),
        warnings: z.array(z.string()),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      try {
        const preview = await previewOrder(user);
        const hvNote = preview.requires_second_confirmation
          ? " NOTE: Total > ₹2,000, a second confirmation will be required."
          : "";
        return formatSuccess(
          `Preview ready (${preview.confirmation_id}): total ₹${preview.total}, ETA ${preview.eta_minutes} min, address "${preview.address}".${hvNote} Show this to the user and ask for explicit confirmation before calling place_order.`,
          preview,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Finalize and place the order using a valid confirmation_id returned by preview_order. ONLY call this after the user has explicitly said yes to the order preview. Never fabricate a confirmation_id. On CONFIRMATION_INVALID, CONFIRMATION_EXPIRED, or CART_CHANGED: call preview_order again, show the new preview, and get user confirmation again. On HIGH_VALUE_CONFIRMATION_REQUIRED (orders strictly above ₹2,000): DO NOT retry automatically—ask the user to explicitly confirm the high-value total again, then call place_order with BOTH confirmation_id and the returned high_value_token.",
      inputSchema: z.object({
        confirmation_id: z.string().min(1).describe("Unexpired confirmation_id from preview_order."),
        high_value_token: z
          .string()
          .min(1)
          .optional()
          .describe("Required on the second call when total > ₹2,000."),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.string(),
        total: z.number(),
        eta_minutes: z.number(),
        address: z.string(),
        placed_at: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const order = await placeOrder(user, args);
        return formatSuccess(
          `Order ${order.order_id} placed! Status: ${order.status}, total ₹${order.total}, ETA ${order.eta_minutes} min.`,
          order,
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Track a specific order by order_id (including full item list and lifecycle events: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED, CANCELLED), or omit order_id to list the authenticated user's 5 most recent orders. On NOT_FOUND, verify the order_id or list recent orders.",
      inputSchema: z.object({
        order_id: z.string().optional().describe("Optional order ID to inspect in detail."),
      }),
      outputSchema: z.object({
        order: OrderDetailSchema.optional(),
        orders: z
          .array(
            z.object({
              order_id: z.string(),
              restaurant_id: z.string(),
              restaurant_name: z.string(),
              status: z.string(),
              total: z.number(),
              eta_minutes: z.number(),
              placed_at: z.string(),
            }),
          )
          .optional(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ order_id }) => {
      try {
        if (order_id) {
          const order = await getOrder(user, order_id);
          return formatSuccess(
            `Order ${order.order_id} from ${order.restaurant_name}: ${order.status} (total ₹${order.total}, ETA ${order.eta_minutes} min).`,
            { order },
          );
        }
        const orders = await listOrders(user, 5);
        return formatSuccess(
          orders.length === 0
            ? "You have no recent orders."
            : `Showing ${orders.length} most recent order(s).`,
          { orders },
        );
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description:
        "Cancel an order belonging to the authenticated user. Orders can ONLY be cancelled while in PLACED or ACCEPTED status. On NOT_CANCELLABLE, inform the user that preparation/delivery has already begun. On NOT_FOUND, verify the order_id with track_order.",
      inputSchema: z.object({
        order_id: z.string().min(1).describe("Order ID to cancel."),
      }),
      outputSchema: z.object({
        order_id: z.string(),
        status: z.string(),
        cancelled_at: z.string(),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ order_id }) => {
      try {
        const res = await cancelOrder(user, order_id);
        return formatSuccess(`Order ${res.order_id} is now ${res.status}.`, res);
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );

  return server;
}

export const mcpHandler = createMcpHandler(({ authInfo }) => {
  const user = authInfo?.extra?.user as AuthenticatedUser | undefined;
  if (!user) {
    throw new Error("Authenticated user missing from MCP request context");
  }
  return buildTwiggyMcpServer(user);
});
