// Ready sizes for frames.
export const sizes = {
  Phone: [['iPhone 17', 402, 874], ['iPhone 17 Pro Max', 440, 956], ['iPhone 16', 393, 852], ['iPhone 16 Plus', 430, 932], ['iPhone SE', 375, 667], ['Android Compact', 412, 917], ['Android Medium', 700, 840]],
  Tablet: [['iPad mini', 744, 1133], ['iPad Pro 11"', 834, 1194], ['iPad Pro 13"', 1032, 1376], ['Android Expanded', 1280, 800]],
  Desktop: [['MacBook Air', 1280, 832], ['MacBook Pro 14"', 1512, 982], ['MacBook Pro 16"', 1728, 1117], ['Desktop', 1440, 1024], ['HD 1080p', 1920, 1080]],
  'Social media': [['Instagram post', 1080, 1350], ['Instagram square', 1080, 1080], ['Story or reel', 1080, 1920], ['X post', 1600, 900], ['Facebook, link preview', 1200, 630], ['LinkedIn post', 1200, 627], ['YouTube thumbnail', 1280, 720], ['YouTube banner', 2560, 1440]],
}
// Paper with 3 mm around it to cut off (12 points on every side), standing. In points of 1/96 inch.
const mm = v => Math.ceil(v * 96 / 25.4 - 1e-9) + 24
export const papers = [['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['A6', 105, 148], ['DL', 99, 210], ['US Letter', 215.9, 279.4], ['US Legal', 215.9, 355.6], ['Tabloid', 279.4, 431.8], ['Half Letter', 139.7, 215.9], ['Business card (EU)', 55, 85], ['Business card (US)', 50.8, 88.9]].map(([name, w, h]) => [name, mm(w), mm(h)])
