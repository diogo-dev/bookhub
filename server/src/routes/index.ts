import { Router } from "express";

import authRoutes from "./auth.routes";
import accountRoutes from "./accounts.routes";
import meRoutes from "./me.routes";
import userRoutes from "./user.routes";
import loanRoutes from "./loans.routes";
import reservationRoutes from "./reservations.routes";
import bookRoutes from "./books.routes";
import authorRoutes from "./authors.routes";
import publisherRoutes from "./publishers.routes";
import languageRoutes from "./languages.routes";
import categoryRoutes from "./categories.routes";
import roleRoutes from "./roles.routes";
import permissionRoutes from "./permissions.routes";
import { rememberRoutePrefix } from "@/infra/metrics/http";

const routes = Router();

routes.get("/", (req, res) => {
    res.json({ message: "root endpoint"});
});

routes.use("/auth", rememberRoutePrefix, authRoutes);
routes.use("/accounts", rememberRoutePrefix, accountRoutes);
routes.use("/me", rememberRoutePrefix, meRoutes);
routes.use("/users", rememberRoutePrefix, userRoutes);
routes.use("/loans", rememberRoutePrefix, loanRoutes);
routes.use("/reservations", rememberRoutePrefix, reservationRoutes);
routes.use("/books", rememberRoutePrefix, bookRoutes);
routes.use("/authors", rememberRoutePrefix, authorRoutes);
routes.use("/publishers", rememberRoutePrefix, publisherRoutes);
routes.use("/languages", rememberRoutePrefix, languageRoutes);
routes.use("/categories", rememberRoutePrefix, categoryRoutes);
routes.use("/roles", rememberRoutePrefix, roleRoutes);
routes.use("/permissions", rememberRoutePrefix, permissionRoutes);

export default routes;