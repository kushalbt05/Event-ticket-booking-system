CREATE TABLE "PaymentOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tickets" INTEGER NOT NULL CHECK ("tickets" >= 1),
    "amountInMinorUnits" INTEGER NOT NULL CHECK ("amountInMinorUnits" >= 0),
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CREATING',
    "razorpayOrderId" TEXT,
    "paymentId" TEXT,
    "refundId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PaymentOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PaymentOrder_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PaymentOrder_razorpayOrderId_key" ON "PaymentOrder"("razorpayOrderId");
CREATE UNIQUE INDEX "PaymentOrder_paymentId_key" ON "PaymentOrder"("paymentId");
CREATE UNIQUE INDEX "PaymentOrder_refundId_key" ON "PaymentOrder"("refundId");
CREATE INDEX "PaymentOrder_userId_eventId_status_idx" ON "PaymentOrder"("userId", "eventId", "status");

ALTER TABLE "Booking" ADD COLUMN "paymentOrderId" TEXT;
CREATE UNIQUE INDEX "Booking_paymentOrderId_key" ON "Booking"("paymentOrderId");
