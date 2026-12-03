
import Coupon from "../models/coupon.model.js";
import Order from "../models/order.model.js";
import User from "../models/user.model.js";
import { stripe } from "../lib/stripe.js";

// ============================================
// CREATE CHECKOUT SESSION
// ============================================

export const createCheckoutSession = async (req, res) => {
    try {
        const { products, couponCode } = req.body;

        if (!Array.isArray(products) || products.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid or empty products array",
            });
        }

        let totalAmount = 0;

        const lineItems = products.map((product) => {
            const amount = Math.round(product.price * 100);
            const quantity = product.quantity || 1;

            totalAmount += amount * quantity;

            return {
                price_data: {
                    currency: "usd",
                    product_data: {
                        name: product.name,
                        images: [product.image],
                    },
                    unit_amount: amount,
                },
                quantity,
            };
        });

        // Apply coupon
        let coupon = null;

        if (couponCode) {
            coupon = await Coupon.findOne({
                code: couponCode,
                userId: req.user._id,
                isActive: true,
                expirationDate: { $gt: new Date() },
            });

            if (coupon) {
                totalAmount -= Math.round(
                    (totalAmount * coupon.discountPercentage) / 100
                );
            }
        }

        // Create Stripe checkout session
        const session = await stripe.checkout.sessions.create({
            allowed_payment_method_types: ["card"],

            line_items: lineItems,

            mode: "payment",

            success_url: `${process.env.CLIENT_URL}/purchase-success?session_id={CHECKOUT_SESSION_ID}`,

            cancel_url: `${process.env.CLIENT_URL}/purchase-cancel`,

            discounts: coupon
                ? [
                      {
                          coupon: await createStripeCoupon(
                              coupon.discountPercentage
                          ),
                      },
                  ]
                : [],

            metadata: {
                userId: req.user._id.toString(),

                couponCode: couponCode || "",

                products: JSON.stringify(
                    products.map((p) => ({
                        id: p._id,
                        quantity: p.quantity || 1,
                        price: p.price,
                    }))
                ),
            },
        });

        // Generate new coupon for eligible purchases
        if (totalAmount >= 20000) {
            await createNewCoupon(req.user._id);
        }

        return res.status(200).json({
            success: true,
            id: session.id,
            totalAmount: totalAmount / 100,
        });

    } catch (error) {
        console.error("Error processing checkout:", error);

        return res.status(500).json({
            success: false,
            message: "Error processing checkout",
            error: error.message,
        });
    }
};


// ============================================
// CHECKOUT SUCCESS
// ============================================

export const checkoutSuccess = async (req, res) => {
    try {
        const { sessionId } = req.body;

        if (!sessionId) {
            return res.status(400).json({
                success: false,
                message: "Stripe session ID is required",
            });
        }

        // Retrieve Stripe session
        const session = await stripe.checkout.sessions.retrieve(sessionId);

        // Verify payment
        if (session.payment_status !== "paid") {
            return res.status(400).json({
                success: false,
                message: "Payment has not been completed",
            });
        }

        // Check existing order
        let order = await Order.findOne({
            stripeSessionId: session.id,
        });

        // If order already exists, return existing order
        if (order) {
            await User.findByIdAndUpdate(
                session.metadata.userId,
                {
                    $set: {
                        cartItems: [],
                    },
                }
            );

            return res.status(200).json({
                success: true,
                message: "Order already exists",
                orderId: order._id,
                order,
            });
        }

        // Create new order
        const products = JSON.parse(session.metadata.products);

        const newOrder = new Order({
            user: session.metadata.userId,

            products: products.map((product) => ({
                product: product.id,
                quantity: product.quantity,
                price: product.price,
            })),

            totalAmount: session.amount_total / 100,

            stripeSessionId: session.id,
        });

        try {
            await newOrder.save();
            order = newOrder;

        } catch (error) {
            // Handle duplicate requests
            if (error.code === 11000) {
                order = await Order.findOne({
                    stripeSessionId: session.id,
                });

                if (!order) {
                    throw error;
                }
            } else {
                throw error;
            }
        }

        // Clear user's cart after successful payment
        await User.findByIdAndUpdate(
            session.metadata.userId,
            {
                $set: {
                    cartItems: [],
                },
            }
        );

        // Deactivate used coupon
        if (session.metadata.couponCode) {
            await Coupon.findOneAndUpdate(
                {
                    code: session.metadata.couponCode,
                    userId: session.metadata.userId,
                },
                {
                    isActive: false,
                }
            );
        }

        return res.status(200).json({
            success: true,
            message: "Payment successful, order created and cart cleared",
            orderId: order._id,
            order,
        });

    } catch (error) {
        console.error("Error processing successful checkout:", error);

        return res.status(500).json({
            success: false,
            message: "Error processing successful checkout",
            error: error.message,
        });
    }
};


// ============================================
// CREATE STRIPE COUPON
// ============================================

async function createStripeCoupon(discountPercentage) {
    const coupon = await stripe.coupons.create({
        percent_off: discountPercentage,
        duration: "once",
    });

    return coupon.id;
}


// ============================================
// CREATE NEW COUPON
// ============================================

async function createNewCoupon(userId) {
    await Coupon.findOneAndDelete({ userId });

    const newCoupon = new Coupon({
        code:
            "GIFT" +
            Math.random().toString(36).substring(2, 8).toUpperCase(),

        discountPercentage: 10,

        expirationDate: new Date(
            Date.now() + 30 * 24 * 60 * 60 * 1000
        ),

        userId,
    });

    await newCoupon.save();

    return newCoupon;
}
