package edu.campus.repair.view;

import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;

/** View routing only; all business operations use REST controllers. */
@Controller
public class PageView {
  @GetMapping({"/login/user", "/login/logistics", "/workspace"})
  public String page() {
    return "forward:/index.html";
  }
}
