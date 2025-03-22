var express = require("express");
var ejs = require('ejs');

const app = express();
const PORT = 3000;

app.set("view engine", "ejs");

app.listen(PORT, (req, res) => {
  console.log("App Started on App:" + PORT);
});

app.get('/',(req,res)=>{
    res.render('index')
})

app.get('/Category',(req,res)=>{
  res.render('category')
})

app.get('/Search-result',(req,res)=>{
  res.render('search-result')
})

app.get('/Category_wise',(req,res)=>{
  res.render('category_wise.ejs')
})
